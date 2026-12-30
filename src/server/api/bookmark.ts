import { createSignedRequest } from "@/lib/hatena-oauth";
import { getDb } from "@/db/client";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { defineHandler, getSession, sameOrigin } from "@/server/context";
import { urlSchema } from "@/server/schemas";
import type { BookmarkRequest, BookmarkResponse, HatenaTagsResponse } from "@/types/habu";
import { generateBookmarkSuggestion } from "@/lib/bookmark-suggestion";
import { isBodyWithinLimit, maxEncodedCommentLength } from "@/lib/hatena-body-limit";

const HATENA_BOOKMARK_API_URL = "https://bookmark.hatenaapis.com/rest/1/my/bookmark";
const HATENA_TAGS_API_URL = "https://bookmark.hatenaapis.com/rest/1/my/tags";

const UrlQuerySchema = z.object({ url: urlSchema });

const BookmarkRequestSchema = z.object({
  url: urlSchema,
  comment: z.string().optional(),
  userContext: z.string().optional(),
  skipAiGeneration: z.boolean().optional(),
}) satisfies z.ZodType<BookmarkRequest>;

interface HatenaBookmarkGetResponse {
  url: string;
  comment: string;
  tags: string[];
  created_datetime: string;
}

/**
 * Get a single bookmark by URL
 * GET /api/habu/bookmark?url=...
 */
export const GET = defineHandler({ query: UrlQuerySchema })(async (c, { query: { url } }) => {
  try {
    // Get DB connection for auth
    const { env } = c;

    // Get current user session
    const session = await getSession(c);

    if (!session?.user) {
      return Response.json({ success: false, error: "Not authenticated" }, { status: 401 });
    }

    // Get user with hatenaToken relation
    const db = getDb(env.DB);

    const user = await db.query.users.findFirst({
      where: eq(users.id, session.user.id),
      with: { hatenaToken: true },
    });

    if (!user?.hatenaToken) {
      return Response.json({ success: false, error: "Hatena not connected" }, { status: 400 });
    }

    const { accessToken: hatenaAccessToken, accessTokenSecret: hatenaAccessTokenSecret } =
      user.hatenaToken;

    // Get consumer credentials from env
    const consumerKey = env.HATENA_CONSUMER_KEY;
    const consumerSecret = env.HATENA_CONSUMER_SECRET;

    if (!consumerKey || !consumerSecret) {
      return Response.json(
        { success: false, error: "Server configuration error" },
        { status: 500 },
      );
    }

    // Build the API URL with the bookmark URL as query param
    const apiUrl = `${HATENA_BOOKMARK_API_URL}?url=${encodeURIComponent(url)}`;

    // Create OAuth signed request
    const authHeaders = createSignedRequest(
      apiUrl,
      "GET",
      hatenaAccessToken,
      hatenaAccessTokenSecret,
      consumerKey,
      consumerSecret,
    );

    const response = await fetch(apiUrl, {
      method: "GET",
      headers: authHeaders,
    });

    if (response.status === 404) {
      return Response.json({ success: false, error: "Bookmark not found" }, { status: 404 });
    }

    if (!response.ok) {
      const errorText = await response.text();
      return Response.json(
        { success: false, error: `Hatena API error: ${response.status} - ${errorText}` },
        { status: response.status },
      );
    }

    const bookmark = (await response.json()) as HatenaBookmarkGetResponse;

    return bookmark;
  } catch (error) {
    console.error("Get bookmark API error:", error);
    return Response.json(
      { success: false, error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 },
    );
  }
});

/**
 * Fetch user's existing tags from Hatena Bookmark API
 */
async function fetchHatenaTags(
  accessToken: string,
  accessTokenSecret: string,
  consumerKey: string,
  consumerSecret: string,
): Promise<string[]> {
  const maxRetries = 3;
  const baseDelay = 500; // 500ms, 1000ms, 2000ms

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    // Generate fresh OAuth headers for each attempt (new nonce/timestamp)
    const authHeaders = createSignedRequest(
      HATENA_TAGS_API_URL,
      "GET",
      accessToken,
      accessTokenSecret,
      consumerKey,
      consumerSecret,
    );

    try {
      const response = await fetch(HATENA_TAGS_API_URL, {
        method: "GET",
        headers: authHeaders,
        redirect: "manual", // Detect silent redirects (CF Workers doesn't support "error")
      });

      // Check for redirect manually (Authorization header may be stripped)
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("Location");
        throw new Error(`Hatena Tags API redirect detected: ${response.status} -> ${location}`);
      }

      if (response.ok) {
        const data = (await response.json()) as HatenaTagsResponse;
        return data.tags.map((t) => t.tag);
      }

      // Handle error
      const errorText = await response.text();
      const wwwAuth = response.headers.get("WWW-Authenticate");
      const problemMatch = wwwAuth?.match(/oauth_problem="([^"]+)"/);

      // Don't retry on non-401 errors or if we have a specific oauth_problem
      if (response.status !== 401 || problemMatch) {
        throw new Error(`Hatena Tags API error: ${response.status} - ${errorText}`);
      }

      // 401 without oauth_problem - retry with backoff
      if (attempt < maxRetries) {
        const delay = baseDelay * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delay));
      } else {
        throw new Error(`Hatena Tags API error: ${response.status} - ${errorText}`);
      }
    } catch (error) {
      if (attempt >= maxRetries) {
        throw error;
      }
      const delay = baseDelay * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  throw new Error("Hatena Tags API error: max retries exceeded");
}

/**
 * Format comment with tags for Hatena Bookmark
 * Format: [tag1][tag2] summary
 * Note: Tags don't count toward the 100 character comment limit
 */
function formatCommentWithTags(summary: string, tags: string[]): string {
  const tagPart = tags.map((t) => `[${t}]`).join("");
  // Tags don't count toward comment limit, so summary can be full 100 chars
  return `${tagPart}${summary}`;
}

/**
 * Fit AI-generated comment within Hatena's body size limit by removing
 * least-important tags (tags are ordered by importance, most important first).
 * Returns the adjusted comment and remaining tags.
 */
function fitCommentToBodyLimit(
  url: string,
  summary: string,
  tags: string[],
): { comment: string; tags: string[] } {
  const budget = maxEncodedCommentLength(url);

  // Try with all tags + full summary
  let comment = formatCommentWithTags(summary, tags);
  if (encodeURIComponent(comment).length <= budget) {
    return { comment, tags };
  }

  // Remove tags from end (least important) one by one
  for (let i = tags.length - 1; i >= 0; i--) {
    const remainingTags = tags.slice(0, i);
    comment = formatCommentWithTags(summary, remainingTags);
    if (encodeURIComponent(comment).length <= budget) {
      return { comment, tags: remainingTags };
    }
  }

  // Even summary alone exceeds budget (URL is very long)
  return { comment: summary, tags: [] };
}

export const POST = defineHandler({ json: BookmarkRequestSchema })(
  sameOrigin,
  async (c, { json }) => {
    try {
      // Get DB connection for auth
      const { env } = c;

      // Get current user session
      const session = await getSession(c);

      if (!session?.user) {
        return Response.json({ success: false, error: "Not authenticated" } as BookmarkResponse, {
          status: 401,
        });
      }

      // Get user with hatenaToken relation
      const db = getDb(env.DB);

      const user = await db.query.users.findFirst({
        where: eq(users.id, session.user.id),
        with: { hatenaToken: true },
      });

      if (!user?.hatenaToken) {
        return Response.json(
          { success: false, error: "Hatena not connected" } as BookmarkResponse,
          {
            status: 400,
          },
        );
      }

      const { accessToken: hatenaAccessToken, accessTokenSecret: hatenaAccessTokenSecret } =
        user.hatenaToken;

      // Get consumer credentials from env
      const consumerKey = env.HATENA_CONSUMER_KEY;
      const consumerSecret = env.HATENA_CONSUMER_SECRET;

      if (!consumerKey || !consumerSecret) {
        return Response.json(
          { success: false, error: "Server configuration error" } as BookmarkResponse,
          { status: 500 },
        );
      }

      let { url } = json;
      const { comment, userContext, skipAiGeneration } = json;

      // Track generated content for response
      let generatedSummary: string | undefined;
      let generatedTags: string[] | undefined;
      let generatedComment: string | undefined;

      // Determine comment to use
      let finalComment = comment;

      // If no comment provided and AI generation is not skipped, generate AI suggestions.
      if (!comment && !skipAiGeneration) {
        try {
          // Fetch user's existing Hatena tags
          const existingTags = await fetchHatenaTags(
            hatenaAccessToken,
            hatenaAccessTokenSecret,
            consumerKey,
            consumerSecret,
          );

          const result = await generateBookmarkSuggestion({
            url,
            existingTags,
            userContext,
          });

          const { summary, tags, canonicalUrl } = result;

          // Fail if summary generation failed (empty or too short)
          if (!summary || summary.length < 10) {
            throw new Error("Failed to generate summary");
          }

          // Fail if no meaningful tags generated (excluding "AI要約")
          const meaningfulTags = tags.filter((t) => t !== "AI要約");
          if (meaningfulTags.length === 0) {
            throw new Error("Failed to generate tags");
          }

          // Use canonical URL if available (cleaner, tracking-free URL)
          if (canonicalUrl) {
            url = canonicalUrl;
          }

          // Store generated content
          generatedSummary = summary;

          // Fit comment within Hatena's body size limit (remove least-important tags if needed)
          const fitted = fitCommentToBodyLimit(url, summary, tags);
          finalComment = fitted.comment;
          generatedTags = fitted.tags;
          generatedComment = finalComment;
        } catch (aiError) {
          console.error("AI suggestion failed:", aiError);
          return Response.json(
            {
              success: false,
              error: aiError instanceof Error ? aiError.message : "AI suggestion failed",
            } as BookmarkResponse,
            { status: 500 },
          );
        }
      }

      // Validate body size before sending to Hatena
      if (finalComment && !isBodyWithinLimit(url, finalComment)) {
        return Response.json(
          {
            success: false,
            error: "Comment is too long for this URL. Please shorten your comment.",
          } as BookmarkResponse,
          { status: 400 },
        );
      }

      // Prepare request body parameters
      const bodyParams: Record<string, string> = { url };
      if (finalComment) {
        bodyParams.comment = finalComment;
      }

      // Create OAuth signed request
      const authHeaders = createSignedRequest(
        HATENA_BOOKMARK_API_URL,
        "POST",
        hatenaAccessToken,
        hatenaAccessTokenSecret,
        consumerKey,
        consumerSecret,
        bodyParams,
      );

      // Make request to Hatena Bookmark API
      const response = await fetch(HATENA_BOOKMARK_API_URL, {
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(bodyParams).toString(),
      });

      if (!response.ok) {
        const errorText = await response.text();

        // Try to parse error message from Hatena
        let errorMessage = `Hatena API error: ${response.status}`;
        try {
          const errorJson = JSON.parse(errorText);
          if (errorJson.message) {
            errorMessage = errorJson.message;
          }
        } catch {
          // If not JSON, use raw text
          if (errorText) {
            errorMessage = errorText;
          }
        }

        return Response.json(
          {
            success: false,
            error: errorMessage,
          } as BookmarkResponse,
          { status: response.status },
        );
      }

      // Success - include generated content in response
      const successResponse: BookmarkResponse = {
        success: true,
        generatedComment,
        generatedSummary,
        generatedTags,
      };

      return Response.json(successResponse, { status: 200 });
    } catch (error) {
      console.error("Bookmark API error:", error);
      return Response.json(
        {
          success: false,
          error: error instanceof Error ? error.message : "Internal server error",
        } as BookmarkResponse,
        { status: 500 },
      );
    }
  },
);

/**
 * Delete a bookmark by URL
 * DELETE /api/habu/bookmark?url=...
 */
export const DELETE = defineHandler({ query: UrlQuerySchema })(
  sameOrigin,
  async (c, { query: { url } }) => {
    try {
      // Get DB connection for auth
      const { env } = c;

      // Get current user session
      const session = await getSession(c);

      if (!session?.user) {
        return Response.json({ success: false, error: "Not authenticated" }, { status: 401 });
      }

      // Get user with hatenaToken relation
      const db = getDb(env.DB);

      const user = await db.query.users.findFirst({
        where: eq(users.id, session.user.id),
        with: { hatenaToken: true },
      });

      if (!user?.hatenaToken) {
        return Response.json({ success: false, error: "Hatena not connected" }, { status: 400 });
      }

      const { accessToken: hatenaAccessToken, accessTokenSecret: hatenaAccessTokenSecret } =
        user.hatenaToken;

      // Get consumer credentials from env
      const consumerKey = env.HATENA_CONSUMER_KEY;
      const consumerSecret = env.HATENA_CONSUMER_SECRET;

      if (!consumerKey || !consumerSecret) {
        return Response.json(
          { success: false, error: "Server configuration error" },
          { status: 500 },
        );
      }

      // Build the API URL with the bookmark URL as query param
      const apiUrl = `${HATENA_BOOKMARK_API_URL}?url=${encodeURIComponent(url)}`;

      // Create OAuth signed request
      const authHeaders = createSignedRequest(
        apiUrl,
        "DELETE",
        hatenaAccessToken,
        hatenaAccessTokenSecret,
        consumerKey,
        consumerSecret,
      );

      const response = await fetch(apiUrl, {
        method: "DELETE",
        headers: authHeaders,
      });

      // 204 No Content means success
      if (response.status === 204) {
        return { success: true };
      }

      if (response.status === 404) {
        return Response.json({ success: false, error: "Bookmark not found" }, { status: 404 });
      }

      if (!response.ok) {
        const errorText = await response.text();
        return Response.json(
          { success: false, error: `Hatena API error: ${response.status} - ${errorText}` },
          { status: response.status },
        );
      }

      return { success: true };
    } catch (error) {
      console.error("Delete bookmark API error:", error);
      return Response.json(
        { success: false, error: error instanceof Error ? error.message : "Internal server error" },
        { status: 500 },
      );
    }
  },
);
