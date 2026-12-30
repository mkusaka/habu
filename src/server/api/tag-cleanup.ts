import { z } from "zod";
import { defineHandler, sameOrigin } from "@/server/context";
import { getHatenaRouteContext } from "@/server/hatena-route-auth";
import {
  applyTagMappings,
  findBookmarksByTag,
  updateBookmarkTags,
} from "@/lib/hatena-bookmark-api";
import type { TagCleanupFailure, TagCleanupResponse, TagMappingCandidate } from "@/types/habu";

const MAX_PREVIEW_ITEMS = 50;

const MappingSchema = z.object({
  sourceTag: z.string().trim(),
  action: z.enum(["update", "delete", "no_change"]),
  targetTag: z.string().trim().optional(),
  reason: z.string().optional(),
  sourceCount: z.number().optional(),
  targetCount: z.number().optional(),
  suggested: z.boolean().optional(),
}) satisfies z.ZodType<TagMappingCandidate>;

/** Keeps only the mappings that change something. */
const TagCleanupRequestSchema = z.object({
  mode: z.enum(["preview", "apply"]),
  mappings: z.array(MappingSchema).transform((mappings, ctx) => {
    const actionable: TagMappingCandidate[] = [];
    const seen = new Set<string>();

    for (const mapping of mappings) {
      const { sourceTag, targetTag, action } = mapping;
      if (!sourceTag) continue;

      if (seen.has(sourceTag)) {
        ctx.addIssue(`Duplicate source tag: ${sourceTag}`);
        return z.NEVER;
      }
      seen.add(sourceTag);

      if (action === "no_change") continue;

      if (action === "update") {
        if (!targetTag) {
          ctx.addIssue(`targetTag is required for ${sourceTag}`);
          return z.NEVER;
        }
        if (targetTag === sourceTag) continue;
        actionable.push(mapping);
        continue;
      }

      actionable.push({ ...mapping, targetTag: undefined });
    }

    return actionable;
  }),
});

export const POST = defineHandler({ json: TagCleanupRequestSchema })(
  sameOrigin,
  async (c, { json: { mode, mappings } }) => {
    try {
      const authResult = await getHatenaRouteContext(c);
      if (!authResult.ok) {
        return Response.json({ success: false, error: authResult.error } as TagCleanupResponse, {
          status: authResult.status,
        });
      }

      if (mappings.length === 0) {
        return {
          success: true,
          mappings: [],
          totalMatched: 0,
          preview: [],
        } satisfies TagCleanupResponse;
      }

      const bookmarksByUrl = new Map<string, NonNullable<TagCleanupResponse["preview"]>[number]>();

      for (const mapping of mappings) {
        const matchedBookmarks = await findBookmarksByTag(authResult.context, mapping.sourceTag);
        for (const bookmark of matchedBookmarks) {
          const existing = bookmarksByUrl.get(bookmark.url);
          if (!existing) {
            bookmarksByUrl.set(bookmark.url, {
              ...bookmark,
              nextTags: bookmark.currentTags,
              matchedSourceTags: [],
            });
          }
        }
      }

      const preview = [...bookmarksByUrl.values()]
        .map((bookmark) => {
          const applied = applyTagMappings(bookmark.currentTags, mappings);
          return {
            ...bookmark,
            nextTags: applied.nextTags,
            matchedSourceTags: applied.matchedSourceTags,
          };
        })
        .filter(
          (bookmark) => bookmark.currentTags.join("\u0000") !== bookmark.nextTags.join("\u0000"),
        );

      if (mode === "preview") {
        return {
          success: true,
          mappings,
          totalMatched: preview.length,
          preview: preview.slice(0, MAX_PREVIEW_ITEMS),
        } satisfies TagCleanupResponse;
      }

      const failures: TagCleanupFailure[] = [];
      let updatedCount = 0;

      for (const bookmark of preview) {
        try {
          await updateBookmarkTags(authResult.context, {
            url: bookmark.url,
            commentText: bookmark.commentText,
            tags: bookmark.nextTags,
            isPrivate: bookmark.isPrivate,
          });
          updatedCount += 1;
        } catch (error) {
          failures.push({
            url: bookmark.url,
            title: bookmark.title,
            error: error instanceof Error ? error.message : "Unknown error",
          });
        }
      }

      return {
        success: true,
        mappings,
        totalMatched: preview.length,
        updatedCount,
        failed: failures,
        preview: preview.slice(0, MAX_PREVIEW_ITEMS),
      } satisfies TagCleanupResponse;
    } catch (error) {
      console.error("Tag cleanup API error:", error);
      return Response.json(
        {
          success: false,
          error: error instanceof Error ? error.message : "Internal server error",
        } as TagCleanupResponse,
        { status: 500 },
      );
    }
  },
);
