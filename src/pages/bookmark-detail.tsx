import { Deferred } from "@inertiajs/react";
import { Bookmark, ExternalLink, ArrowLeft, AlertCircle, Home } from "lucide-react";
import { CopyButton } from "@/components/copy-button";
import { Field, FieldLabel } from "@/components/ui/field";
import { LinkButton } from "@/components/ui/link-button";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { BookmarkEditForm } from "@/components/bookmarks/bookmark-edit-form";
import { buildBookmarksHref } from "@/lib/bookmark-paths";

import type { FetchBookmarkResult } from "@/server/bookmark-page-data";

interface BookmarkDetailPageProps {
  bookmarkUrl: string;
  page: number;
  tags: string[];
  /** Deferred: missing until the Hatena API has answered */
  result?: FetchBookmarkResult;
}

function BookmarkDetailLoading() {
  return (
    <div className="space-y-4">
      {/* URL Display skeleton */}
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-8" /> {/* "URL" label: text-sm leading-none */}
        <div className="flex items-center gap-2 p-2 bg-muted rounded-md">
          <Skeleton className="h-5 flex-1" /> {/* URL text: text-sm */}
          <Skeleton className="size-4" /> {/* Copy icon */}
          <Skeleton className="size-4" /> {/* ExternalLink icon */}
          <Skeleton className="size-4" /> {/* Bookmark icon */}
        </div>
      </div>
      {/* Title Display skeleton */}
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-8" /> {/* "Title" label: text-sm leading-none */}
        <div className="p-2 bg-muted rounded-md">
          <Skeleton className="h-5 w-3/4" /> {/* Title text: text-sm */}
        </div>
      </div>
      {/* Comment textarea skeleton */}
      <div className="space-y-2">
        <Skeleton className="h-3.5 w-16" /> {/* "Comment" label */}
        <Skeleton className="h-[74px] w-full" /> {/* Textarea (rows=3) */}
        {/* Tag preview */}
        <div className="flex flex-wrap gap-1">
          <Skeleton className="h-5 w-12" /> {/* tag chip */}
          <Skeleton className="h-5 w-16" /> {/* tag chip */}
          <Skeleton className="h-5 w-10" /> {/* tag chip */}
        </div>
        {/* Comment text preview */}
        <div className="space-y-1">
          <Skeleton className="h-4 w-full" /> {/* text-xs line 1 */}
          <Skeleton className="h-4 w-2/3" /> {/* text-xs line 2 */}
        </div>
      </div>
      {/* Context toggle skeleton */}
      <div className="flex items-center gap-2">
        <Skeleton className="size-4" /> {/* Chevron icon */}
        <Skeleton className="h-3.5 w-44" /> {/* "Add context...": text-sm */}
      </div>
      {/* Bookmarked at skeleton */}
      <Skeleton className="h-4 w-48" /> {/* Bookmarked date: text-xs */}
      {/* Action buttons skeleton - Generate / Update */}
      <div className="flex gap-2">
        <Skeleton className="h-11 flex-1" /> {/* Generate button */}
        <Skeleton className="h-11 flex-1" /> {/* Update button */}
      </div>
      {/* Chat button skeleton */}
      <Skeleton className="h-11 w-full" />
      {/* Delete button skeleton */}
      <Skeleton className="h-11 w-full" />
      {/* Back to Bookmarks button skeleton */}
      <div className="pt-2">
        <Skeleton className="h-9 w-full" />
      </div>
    </div>
  );
}

function BookmarkDetailContent({ bookmarkUrl, page, tags, result }: BookmarkDetailPageProps) {
  if (!result) {
    return null;
  }

  const backHref = buildBookmarksHref(page, tags);

  if (!result.success) {
    return (
      <div className="space-y-4">
        <Alert variant="destructive">
          <AlertCircle />
          <AlertTitle>Failed to load bookmark</AlertTitle>
          <AlertDescription>{result.error}</AlertDescription>
        </Alert>
        <LinkButton href={backHref} variant="outline" className="w-full">
          <ArrowLeft className="size-4 mr-2" />
          Back to Bookmarks
        </LinkButton>
      </div>
    );
  }

  // Format initial comment with tags
  const initialComment = result.bookmark
    ? (result.bookmark.tags?.length ? result.bookmark.tags.map((t) => `[${t}]`).join("") : "") +
      (result.bookmark.comment || "")
    : "";

  return (
    <div className="space-y-4">
      {/* URL Display (static) */}
      <Field>
        <FieldLabel>URL</FieldLabel>
        <div className="flex items-center gap-2 p-2 bg-muted rounded-md">
          <span className="text-sm truncate flex-1">{bookmarkUrl}</span>
          <CopyButton text={bookmarkUrl} label="URL" />
          <a
            href={bookmarkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground"
            title="Open page"
          >
            <ExternalLink className="size-4" />
          </a>
          <a
            href={`https://b.hatena.ne.jp/entry/${bookmarkUrl.startsWith("https://") ? "s/" + bookmarkUrl.slice(8) : bookmarkUrl}`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground"
            title="View on Hatena Bookmark"
          >
            <Bookmark className="size-4" />
          </a>
        </div>
      </Field>

      {/* Title Display (static) */}
      <Field>
        <FieldLabel>Title</FieldLabel>
        <div className="p-2 bg-muted rounded-md text-sm">
          {result.title || <span className="text-muted-foreground">No title</span>}
        </div>
      </Field>

      {/* Interactive Form (client component) */}
      <BookmarkEditForm
        bookmarkUrl={bookmarkUrl}
        initialComment={initialComment}
        bookmarkedAt={result.bookmark?.created_datetime}
      />

      {/* Navigation */}
      <div className="pt-2">
        <LinkButton href={backHref} variant="outline" className="w-full" size="sm">
          <ArrowLeft className="size-4 mr-2" />
          Back to Bookmarks
        </LinkButton>
      </div>
    </div>
  );
}

export default function BookmarkDetailPage(props: BookmarkDetailPageProps) {
  return (
    <div className="w-full py-8">
      <header className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-3">
          <Bookmark className="size-6" />
          <h1 className="text-2xl font-bold tracking-tight">Edit Bookmark</h1>
        </div>
        <LinkButton href="/" variant="ghost" size="icon" aria-label="Go Home">
          <Home className="size-5" />
        </LinkButton>
      </header>
      <Deferred data="result" fallback={<BookmarkDetailLoading />}>
        <BookmarkDetailContent {...props} />
      </Deferred>
    </div>
  );
}
