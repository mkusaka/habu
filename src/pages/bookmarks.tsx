import { Deferred, Link } from "@inertiajs/react";
import { Bookmark, Home, AlertCircle, ExternalLink, Search, Settings, Tags } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { LinkButton } from "@/components/ui/link-button";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Pagination as UIPagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
} from "@/components/ui/pagination";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { RefreshButton } from "@/components/bookmarks/refresh-button";
import { RegenerateButton } from "@/components/bookmarks/regenerate-button";
import { BulkRegenerateButton } from "@/components/bookmarks/bulk-regenerate-button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { buildBookmarkDetailHref, buildBookmarksHref } from "@/lib/bookmark-paths";

import type { FetchBookmarksResult } from "@/server/bookmark-page-data";

const PAGE_SIZE = 20;

interface BookmarksPageProps {
  page: number;
  tags: string[];
  hasHatena: boolean;
  /** Deferred: missing until the Hatena API has answered */
  result?: FetchBookmarksResult;
}

function addTagFilter(tags: readonly string[], tag: string) {
  return tags.includes(tag) ? [...tags] : [...tags, tag];
}

function removeTagFilter(tags: readonly string[], tag: string) {
  return tags.filter((currentTag) => currentTag !== tag);
}

function formatDate(dateStr: string) {
  if (!dateStr) return "";
  try {
    const date = new Date(dateStr);
    return date.toLocaleString("ja-JP", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone: "Asia/Tokyo", // Fix timezone to prevent hydration mismatch
    });
  } catch {
    return dateStr;
  }
}

function extractComment(comment: string) {
  return comment.replace(/^(\[[^\]]+\])+/, "").trim();
}

function BookmarkListLoading({ page, tags }: { page: number; tags: string[] }) {
  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="space-y-2">
          {Array.from({ length: 20 }).map((_, i) => (
            <div key={i} className="w-full p-3 rounded-md border">
              {/* Header skeleton */}
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 flex-1" />
                <div className="flex items-center gap-1 flex-shrink-0">
                  <Skeleton className="size-6 rounded" />
                  <Skeleton className="size-6 rounded" />
                  <Skeleton className="size-6 rounded" />
                </div>
              </div>
              {/* Body skeleton */}
              <div className="mt-1 space-y-1">
                <div className="flex gap-1">
                  <Skeleton className="h-5 w-12 rounded" />
                  <Skeleton className="h-5 w-16 rounded" />
                  <Skeleton className="h-5 w-10 rounded" />
                </div>
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-24" />
              </div>
            </div>
          ))}
        </div>
      </div>
      {/* Pagination (footer) - show during loading to keep layout stable */}
      <Pagination page={page} hasMore={true} tags={tags} />
    </div>
  );
}

function BookmarkList({ page, tags, result }: Omit<BookmarksPageProps, "hasHatena">) {
  if (!result) {
    return null;
  }

  if (!result.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle />
        <AlertTitle>Failed to load bookmarks</AlertTitle>
        <AlertDescription>{result.error}</AlertDescription>
      </Alert>
    );
  }

  const bookmarks = result.bookmarks || [];
  const hasMore = bookmarks.length === PAGE_SIZE;

  if (bookmarks.length === 0) {
    return (
      <Empty className="border-dashed">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Bookmark />
          </EmptyMedia>
          <EmptyTitle>No bookmarks found</EmptyTitle>
          <EmptyDescription>
            {tags.length > 0
              ? "No bookmarks matched the selected tags. Clear filters or try different tags."
              : "Connect Hatena and start saving bookmarks to build your list."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="space-y-2">
          {bookmarks.map((bookmark, index) => (
            <div
              key={`${bookmark.url}-${index}`}
              className="relative isolate w-full rounded-md border p-3 text-left transition-colors hover:bg-muted/50"
            >
              <Link
                href={buildBookmarkDetailHref(bookmark.url, page, tags)}
                className="absolute inset-0"
                aria-label={`Edit bookmark: ${bookmark.title || bookmark.url}`}
              />
              {/* Header: Title + Action buttons */}
              <div className="flex items-center gap-2">
                <h3 className="font-medium text-sm truncate flex-1 min-w-0">
                  {bookmark.title || bookmark.url}
                </h3>
                <div className="relative z-10 flex flex-shrink-0 items-center gap-1">
                  <RegenerateButton url={bookmark.url} title={bookmark.title} />
                  <a
                    href={bookmark.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex size-9 items-center justify-center rounded-md text-foreground/80 transition-colors hover:bg-accent hover:text-accent-foreground"
                    title="Open page"
                  >
                    <ExternalLink className="size-4" />
                  </a>
                  <a
                    href={`https://b.hatena.ne.jp/entry/${bookmark.url.startsWith("https://") ? "s/" + bookmark.url.slice(8) : bookmark.url}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex size-9 items-center justify-center rounded-md text-foreground/80 transition-colors hover:bg-accent hover:text-accent-foreground"
                    title="View on Hatena Bookmark"
                  >
                    <Bookmark className="size-4" />
                  </a>
                </div>
              </div>
              {/* Body: Tags, Comment, Date */}
              <div className="mt-1">
                {bookmark.tags.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {bookmark.tags.map((tag, i) => (
                      <Badge
                        key={i}
                        asChild
                        variant={tags.includes(tag) ? "default" : "secondary"}
                        className="relative z-10"
                      >
                        <Link href={buildBookmarksHref(1, addTagFilter(tags, tag))}>{tag}</Link>
                      </Badge>
                    ))}
                  </div>
                )}
                {extractComment(bookmark.comment) && (
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                    {extractComment(bookmark.comment)}
                  </p>
                )}
                <p className="text-xs text-muted-foreground mt-1">
                  {formatDate(bookmark.bookmarkedAt)}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Pagination (footer) */}
      <Pagination page={page} hasMore={hasMore} tags={tags} />
    </div>
  );
}

function Pagination({ page, hasMore, tags }: { page: number; hasMore: boolean; tags: string[] }) {
  return (
    <UIPagination className="shrink-0 pt-2">
      <PaginationContent className="w-full justify-between">
        <PaginationItem>
          {page > 1 ? (
            <PaginationLink asChild size="default" className="gap-1 px-2.5 sm:pl-2.5">
              <Link href={buildBookmarksHref(page - 1, tags)}>
                <span aria-hidden>←</span>
                <span className="hidden sm:block">Previous</span>
              </Link>
            </PaginationLink>
          ) : (
            <PaginationLink
              size="default"
              className="pointer-events-none gap-1 px-2.5 opacity-50 sm:pl-2.5"
              aria-disabled="true"
            >
              <span aria-hidden>←</span>
              <span className="hidden sm:block">Previous</span>
            </PaginationLink>
          )}
        </PaginationItem>
        <PaginationItem>
          <PaginationLink asChild isActive size="sm">
            <Link href={buildBookmarksHref(page, tags)}>Page {page}</Link>
          </PaginationLink>
        </PaginationItem>
        <PaginationItem>
          {hasMore ? (
            <PaginationLink asChild size="default" className="gap-1 px-2.5 sm:pr-2.5">
              <Link href={buildBookmarksHref(page + 1, tags)}>
                <span className="hidden sm:block">Next</span>
                <span aria-hidden>→</span>
              </Link>
            </PaginationLink>
          ) : (
            <PaginationLink
              size="default"
              className="pointer-events-none gap-1 px-2.5 opacity-50 sm:pr-2.5"
              aria-disabled="true"
            >
              <span className="hidden sm:block">Next</span>
              <span aria-hidden>→</span>
            </PaginationLink>
          )}
        </PaginationItem>
      </PaginationContent>
    </UIPagination>
  );
}

export default function BookmarksPage({ page, tags, hasHatena, result }: BookmarksPageProps) {
  return (
    <div className="size-full py-8">
      <header className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-3">
          <Bookmark className="size-6" />
          <h1 className="text-2xl font-bold tracking-tight">Bookmarks</h1>
        </div>
        <div className="flex items-center gap-1">
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href="/bookmarks/tags"
                className={buttonVariants({ variant: "ghost", size: "icon" })}
              >
                <Tags className="size-5" />
                <span className="sr-only">Tag Cleanup</span>
              </Link>
            </TooltipTrigger>
            <TooltipContent>Tag Cleanup</TooltipContent>
          </Tooltip>
          <TooltipProvider>
            <BulkRegenerateButton page={page} tags={tags} />
          </TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Link href="/search" className={buttonVariants({ variant: "ghost", size: "icon" })}>
                <Search className="size-5" />
                <span className="sr-only">Search</span>
              </Link>
            </TooltipTrigger>
            <TooltipContent>Search</TooltipContent>
          </Tooltip>
          <RefreshButton />
          <LinkButton href="/" variant="ghost" size="icon">
            <Home className="size-5" />
          </LinkButton>
        </div>
      </header>
      <div className="flex flex-1 min-h-0 flex-col gap-6">
        {tags.length > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span className="text-muted-foreground shrink-0">
                Filtering by {tags.length > 1 ? "tags" : "tag"}
              </span>
              {tags.map((tag) => (
                <Badge key={tag} asChild variant="secondary" className="hover:bg-secondary/90">
                  <Link href={buildBookmarksHref(1, removeTagFilter(tags, tag))}>{tag} ×</Link>
                </Badge>
              ))}
            </div>
            <LinkButton href="/bookmarks" variant="outline" size="sm">
              Clear all
            </LinkButton>
          </div>
        )}
        {/* Connect to Hatena (only when not connected) */}
        {!hasHatena && (
          <LinkButton href="/settings" variant="outline" size="sm" className="w-full shrink-0">
            <Settings className="size-4 mr-2" />
            Connect to Hatena Bookmark
          </LinkButton>
        )}
        <div className="flex-1 min-h-0 flex flex-col">
          <Deferred data="result" fallback={<BookmarkListLoading page={page} tags={tags} />}>
            <BookmarkList page={page} tags={tags} result={result} />
          </Deferred>
        </div>
      </div>
    </div>
  );
}
