import { appendTagFilters } from "@/lib/bookmark-tag-filter";
import { createSignedRequest } from "@/lib/hatena-oauth";
import { fetchPageMeta, isMetaExtractionResult } from "@/lib/page-meta";
import type { AppContext } from "@/server/context";
import { getHatenaRouteContext } from "@/server/hatena-route-auth";

const HATENA_MY_API_URL = "https://bookmark.hatenaapis.com/rest/1/my";

interface HatenaMyResponse {
  name: string;
}

interface HatenaBookmarkEntry {
  title: string;
  canonical_url: string;
}

interface HatenaBookmarkItem {
  url: string;
  comment: string;
  tags: string[];
  created: string;
  entry: HatenaBookmarkEntry;
}

interface HatenaBookmarksApiResponse {
  item: {
    bookmarks: HatenaBookmarkItem[];
  };
}

interface BookmarkItem {
  url: string;
  title: string;
  comment: string;
  tags: string[];
  bookmarkedAt: string;
}

export interface FetchBookmarksResult {
  success: boolean;
  error?: string;
  bookmarks?: BookmarkItem[];
  username?: string;
}

export async function fetchBookmarks(
  c: AppContext,
  page: number,
  tags: string[],
): Promise<FetchBookmarksResult> {
  const auth = await getHatenaRouteContext(c);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const { accessToken, accessTokenSecret, consumerKey, consumerSecret } = auth.context;

  const authHeaders = createSignedRequest(
    HATENA_MY_API_URL,
    "GET",
    accessToken,
    accessTokenSecret,
    consumerKey,
    consumerSecret,
  );

  const myResponse = await fetch(HATENA_MY_API_URL, {
    method: "GET",
    headers: authHeaders,
  });

  if (!myResponse.ok) {
    const errorText = await myResponse.text();
    return {
      success: false,
      error: `Failed to get user info: ${myResponse.status} - ${errorText}`,
    };
  }

  const myData = (await myResponse.json()) as HatenaMyResponse;
  const username = myData.name;

  const bookmarkParams = new URLSearchParams({ page: String(page) });
  appendTagFilters(bookmarkParams, tags);
  const bookmarksApiUrl = `https://b.hatena.ne.jp/api/users/${username}/bookmarks?${bookmarkParams.toString()}`;

  const bookmarksResponse = await fetch(bookmarksApiUrl, {
    headers: {
      Accept: "application/json",
    },
  });

  if (!bookmarksResponse.ok) {
    return { success: false, error: `Failed to fetch bookmarks: ${bookmarksResponse.status}` };
  }

  const bookmarksData = (await bookmarksResponse.json()) as HatenaBookmarksApiResponse;

  const bookmarks: BookmarkItem[] = bookmarksData.item.bookmarks.map((item) => ({
    url: item.entry.canonical_url || item.url,
    title: item.entry.title,
    comment: item.comment,
    tags: item.tags,
    bookmarkedAt: item.created,
  }));

  return { success: true, bookmarks, username };
}

const HATENA_BOOKMARK_API_URL = "https://bookmark.hatenaapis.com/rest/1/my/bookmark";

interface HatenaBookmarkGetResponse {
  url: string;
  comment: string;
  tags: string[];
  created_datetime: string;
}

interface PageMetadata {
  title?: string;
  description?: string;
  siteName?: string;
  lang?: string;
}

export interface FetchBookmarkResult {
  success: boolean;
  error?: string;
  bookmark?: HatenaBookmarkGetResponse;
  title?: string;
  metadata?: PageMetadata;
}

export async function fetchBookmarkData(
  c: AppContext,
  bookmarkUrl: string,
): Promise<FetchBookmarkResult> {
  if (!bookmarkUrl) {
    return { success: false, error: "No URL specified" };
  }

  const auth = await getHatenaRouteContext(c);
  if (!auth.ok) {
    return { success: false, error: auth.error };
  }
  const { accessToken, accessTokenSecret, consumerKey, consumerSecret } = auth.context;

  // Fetch bookmark and metadata in parallel
  const apiUrl = `${HATENA_BOOKMARK_API_URL}?url=${encodeURIComponent(bookmarkUrl)}`;
  const authHeaders = createSignedRequest(
    apiUrl,
    "GET",
    accessToken,
    accessTokenSecret,
    consumerKey,
    consumerSecret,
  );

  const [bookmarkResponse, metaResult] = await Promise.all([
    fetch(apiUrl, { method: "GET", headers: authHeaders }),
    fetchPageMeta(bookmarkUrl).catch(() => null),
  ]);

  // Parse title and metadata
  let title: string | undefined;
  let metadata: PageMetadata | undefined;
  if (metaResult && isMetaExtractionResult(metaResult)) {
    title = metaResult.title || metaResult.og?.title || metaResult.twitter?.title;
    metadata = {
      title,
      description: metaResult.description || metaResult.og?.description,
      siteName: metaResult.og?.siteName,
      lang: metaResult.lang,
    };
  }

  // Handle bookmark response
  if (bookmarkResponse.status === 404) {
    // Bookmark doesn't exist yet - that's okay for new bookmarks
    return { success: true, bookmark: undefined, title, metadata };
  }

  if (!bookmarkResponse.ok) {
    const errorText = await bookmarkResponse.text();
    return { success: false, error: `Hatena API error: ${bookmarkResponse.status} - ${errorText}` };
  }

  const bookmark = (await bookmarkResponse.json()) as HatenaBookmarkGetResponse;
  return { success: true, bookmark, title, metadata };
}
