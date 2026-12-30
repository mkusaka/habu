import { fetchPageMeta, isMetaExtractionResult } from "@/lib/page-meta";
import { z } from "zod";
import { defineHandler } from "@/server/context";
import { urlSchema } from "@/server/schemas";

interface MetaResponse {
  title?: string;
  description?: string;
  image?: string;
}

/**
 * Fetch page metadata (title, description, og:image) from a URL
 */
export const GET = defineHandler({ query: z.object({ url: urlSchema }) })(async (
  c,
  { query: { url } },
) => {
  try {
    const result = await fetchPageMeta(url);

    if (!isMetaExtractionResult(result)) {
      return Response.json({ error: "URL does not return HTML" }, { status: 400 });
    }

    const meta: MetaResponse = {
      title: result.og.title || result.twitter.title || result.title || undefined,
      description:
        result.og.description || result.twitter.description || result.description || undefined,
      image: result.og.image || result.twitter.image || undefined,
    };

    return meta;
  } catch (error) {
    console.error("Meta fetch error:", error);
    return Response.json({ error: "Failed to fetch page metadata" }, { status: 500 });
  }
});
