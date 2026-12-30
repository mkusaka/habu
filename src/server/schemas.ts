import { z } from "zod";
import { normalizeTagFilters } from "@/lib/bookmark-tag-filter";

export const urlSchema = z
  .string("URL is required")
  .min(1, "URL is required")
  .refine((url) => URL.canParse(url), "Invalid URL format");

/** Query text of a page or a redirect, where a broken value counts as a missing one. */
export const optionalText = z.string().trim().min(1).optional().catch(undefined);

export const pageNumber = z.coerce.number().int().min(1);

export const tagFilters = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform(normalizeTagFilters);
