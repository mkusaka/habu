import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  safeValidateUIMessages,
  streamText,
  tool,
  stepCountIs,
  type ToolSet,
  type UIMessage,
} from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { z } from "zod";
import { defineHandler, getSession } from "@/server/context";
import { buildBookmarkUserContextForUser } from "@/lib/bookmark-user-context";
import { applyChatRequestToMessages } from "@/lib/chat-request-messages";
import { getChatThreadForHatenaAccount, saveChatThreadForHatenaAccount } from "@/lib/chat-history";
import { buildChatSystemPrompt, buildChatUserContext, type ChatContext } from "@/lib/chat-context";
import { buildChatToolSummary } from "@/lib/chat-tool-summary";
import {
  fetchPageMarkdownSchema,
  fetchPageMarkdownTool,
} from "@/lib/bookmark-tools/fetch-page-markdown";
import {
  filterBookmarksByTags,
  filterBookmarksByTagsSchema,
} from "@/lib/bookmark-tools/filter-bookmarks-by-tags";
import { getBookmark, getBookmarkSchema } from "@/lib/bookmark-tools/get-bookmark";
import { listBookmarks, listBookmarksSchema } from "@/lib/bookmark-tools/list-bookmarks";
import { listTags, listTagsSchema } from "@/lib/bookmark-tools/list-tags";
import { searchBookmarks, searchBookmarksSchema } from "@/lib/bookmark-tools/search-bookmarks";
import type { ToolResult } from "@/lib/bookmark-tools/types";

const UserMessageSchema = z
  .looseObject({ role: z.literal("user") })
  .transform(async (message, ctx): Promise<UIMessage> => {
    const result = await safeValidateUIMessages({ messages: [message] });
    if (!result.success) {
      ctx.addIssue("Invalid message");
      return z.NEVER;
    }
    return result.data[0];
  });

const ChatRequestSchema = z
  .object({
    id: z.string("Session ID is required").min(1, "Session ID is required"),
    trigger: z.enum(["submit-message", "regenerate-message"]).default("submit-message"),
    message: UserMessageSchema.optional(),
    messageId: z.string().optional(),
    context: z.object({
      url: z.string().optional(),
      query: z.string().optional(),
      markdown: z.string().optional(),
      metadata: z
        .object({
          title: z.string().optional(),
          description: z.string().optional(),
          lang: z.string().optional(),
          ogType: z.string().optional(),
          siteName: z.string().optional(),
          keywords: z.string().optional(),
          author: z.string().optional(),
        })
        .optional(),
      existingComment: z.string().optional(),
      existingTags: z.array(z.string()).optional(),
    }) satisfies z.ZodType<ChatContext>,
  })
  .refine(
    (body) => body.trigger !== "submit-message" || body.message,
    "Latest message is required",
  );

function toToolOutput<T>(result: ToolResult<T>): T | { error: string } {
  return result.success ? result.data : { error: result.error };
}

export const POST = defineHandler({ json: ChatRequestSchema })(async (c, { json: body }) => {
  try {
    const { env } = c;

    // Verify session
    const session = await getSession(c);

    if (!session?.user) {
      return new Response(JSON.stringify({ error: "Not authenticated" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const bookmarkContext = await buildBookmarkUserContextForUser(session.user.id, env.DB);
    if (!bookmarkContext) {
      return new Response(JSON.stringify({ error: "User not found" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (!bookmarkContext.hatenaId) {
      return new Response(JSON.stringify({ error: "Hatena not connected" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    const hatenaId = bookmarkContext.hatenaId;

    const { context, id: threadId } = body;

    const openaiApiKey = env.OPENAI_API_KEY;
    if (!openaiApiKey) {
      return new Response(JSON.stringify({ error: "OpenAI API key not configured" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const openai = createOpenAI({
      apiKey: openaiApiKey,
    });

    // Build system prompt (AI instructions only, no user content)
    const systemPrompt = buildChatSystemPrompt();

    // Build user context message (page content as data)
    const userContextMessage = buildChatUserContext(context);

    // Create tools
    const toolEnv = {
      HATENA_CONSUMER_KEY: env.HATENA_CONSUMER_KEY,
      HATENA_CONSUMER_SECRET: env.HATENA_CONSUMER_SECRET,
      BROWSER_RENDERING_ACCOUNT_ID: env.BROWSER_RENDERING_ACCOUNT_ID,
      BROWSER_RENDERING_API_TOKEN: env.BROWSER_RENDERING_API_TOKEN,
    };

    const tools: ToolSet = {
      web_search: openai.tools.webSearch({}),
      fetch_markdown: tool({
        description:
          "Fetch the markdown content of a public web page by URL. Use this when you need the actual page content.",
        inputSchema: fetchPageMarkdownSchema,
        execute: async (input) =>
          toToolOutput(await fetchPageMarkdownTool(input, bookmarkContext, toolEnv)),
      }),
      list_bookmarks: tool({
        description:
          "List your Hatena bookmarks in reverse chronological order. Use this for browsing recent bookmarks or paginating through them.",
        inputSchema: listBookmarksSchema,
        execute: async (input) =>
          toToolOutput(await listBookmarks(input, bookmarkContext, toolEnv)),
      }),
      list_tags: tool({
        description: "List your Hatena bookmark tags with counts.",
        inputSchema: listTagsSchema,
        execute: async (input) => toToolOutput(await listTags(input, bookmarkContext, toolEnv)),
      }),
      search_bookmarks: tool({
        description:
          "Search your Hatena bookmarks by keyword across title, URL, comment text, and tags. Hatena search recall is imperfect, so use multiple related keyword passes and aggregate the results when the user asks about previously saved bookmarks.",
        inputSchema: searchBookmarksSchema,
        execute: async (input) =>
          toToolOutput(await searchBookmarks(input, bookmarkContext, toolEnv)),
      }),
      filter_bookmarks_by_tags: tool({
        description: "Filter your Hatena bookmarks by one or more tags.",
        inputSchema: filterBookmarksByTagsSchema,
        execute: async (input) =>
          toToolOutput(await filterBookmarksByTags(input, bookmarkContext, toolEnv)),
      }),
      get_bookmark: tool({
        description:
          "Get the exact Hatena bookmark for a specific URL. Use this when the user asks whether a URL is already bookmarked or wants its saved comment/tags.",
        inputSchema: getBookmarkSchema,
        execute: async (input) => toToolOutput(await getBookmark(input, bookmarkContext, toolEnv)),
      }),
    };

    const previousThread = await getChatThreadForHatenaAccount(hatenaId, threadId, env.DB);
    const previousMessages = previousThread?.messages ?? [];
    const requestMessages = applyChatRequestToMessages(previousMessages, body);

    const contextMessages: UIMessage[] =
      requestMessages.length === 1
        ? [
            {
              id: `context-${threadId}`,
              role: "user",
              parts: [{ type: "text", text: userContextMessage }],
            },
            {
              id: `context-ack-${threadId}`,
              role: "assistant",
              parts: [
                { type: "text", text: "I understand the search context. How can I help you?" },
              ],
            },
          ]
        : [];

    const stream = createUIMessageStream<UIMessage>({
      originalMessages: requestMessages,
      onFinish: async ({ messages: finalMessages, isAborted }) => {
        if (isAborted) {
          return;
        }

        await saveChatThreadForHatenaAccount({
          threadId,
          userId: session.user.id,
          hatenaId,
          query: context.query,
          url: context.url,
          title: context.metadata?.title || context.query || context.url || "Search Session",
          messages: finalMessages,
          dbBinding: env.DB,
        });
      },
      execute: async ({ writer }) => {
        const result = streamText({
          model: openai("gpt-5.4"),
          system: systemPrompt,
          messages: await convertToModelMessages([...contextMessages, ...requestMessages]),
          tools,
          maxOutputTokens: 3072,
          stopWhen: stepCountIs(8),
          onToolExecutionEnd: ({ toolCall, toolOutput, toolExecutionMs }) => {
            writer.write({
              type: "data-tool-summary",
              id: toolCall.toolCallId,
              data: buildChatToolSummary({
                toolCallId: toolCall.toolCallId,
                toolName: toolCall.toolName,
                input: toolCall.input,
                output: toolOutput.type === "tool-result" ? toolOutput.output : undefined,
                error: toolOutput.type === "tool-error" ? toolOutput.error : undefined,
                durationMs: toolExecutionMs,
              }),
            });
          },
        });

        writer.merge(
          result.toUIMessageStream({
            sendReasoning: false,
            sendSources: true,
          }),
        );
      },
    });

    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    console.error("Chat API error:", error);
    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Unknown error",
      }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
});
