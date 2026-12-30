import { defer, inertia, serializePage, type RootView } from "@hono/inertia";
import { Hono } from "hono";
import { z } from "zod";
import { listBookmarks } from "@/lib/bookmark-tools/list-bookmarks";
import { buildBookmarkUserContextForUser } from "@/lib/bookmark-user-context";
import { getChatThreadForHatenaAccount, listChatThreadsForHatenaAccount } from "@/lib/chat-history";
import { buildChatPageContextForUser } from "@/lib/chat-page-context";
import { fetchBookmarkData, fetchBookmarks } from "@/server/bookmark-page-data";
import {
  defineHandler,
  defineMiddleware,
  getSession,
  type AppContext,
  type AppEnv,
} from "@/server/context";
import { getHatenaConnectionStatus } from "@/server/hatena-status";
import { optionalText, pageNumber, tagFilters } from "@/server/schemas";

const APP_ROOT = '<div id="app"';

const rootView: RootView = async (page, c) => {
  const { ASSETS } = c.env as CloudflareEnv;
  const html = await (await ASSETS.fetch(new URL("/index.html", c.req.url))).text();
  if (!html.includes(APP_ROOT)) {
    throw new Error("index.html has no app root element");
  }
  const pageScript = `<script data-page="app" type="application/json">${serializePage(page)}</script>`;
  // A function, because page data may contain "$&"-style replacement patterns
  return html.replace(APP_ROOT, () => pageScript + APP_ROOT);
};

function isPublicHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/** The signed-in Hatena account, or the reason search pages cannot be shown. */
async function getSearchAccount(c: AppContext) {
  const session = await getSession(c);
  if (!session?.user) {
    return { gate: "signed-out" } as const;
  }

  const bookmarkContext = await buildBookmarkUserContextForUser(session.user.id, c.env.DB);
  if (!bookmarkContext?.hatenaId) {
    return { gate: "no-hatena" } as const;
  }

  return {
    userId: session.user.id,
    hatenaId: bookmarkContext.hatenaId,
    bookmarkContext,
  };
}

// A page opens with whatever its URL holds, so these schemas replace broken values and never fail
const text = z.string().catch("");

const HomeQuery = z.object({ url: text, title: text, text, ac: optionalText });
const SettingsQuery = z.object({ error: optionalText, success: optionalText });
const BookmarkListQuery = z.object({ page: pageNumber.catch(1), tag: tagFilters });
const BookmarkDetailQuery = BookmarkListQuery.extend({ url: text });
const SearchQuery = z.object({ url: optionalText, q: optionalText });

export const pages = new Hono<AppEnv>();

pages.use(
  defineMiddleware(async (c, next) => {
    await next();
    c.header("Cache-Control", "private, no-store");
  }),
);
// The version makes tabs from an older deployment reload before they request removed chunks
pages.use(inertia({ version: import.meta.env.VITE_GIT_SHA ?? "dev", rootView }));

pages.get(
  "/",
  defineHandler({ query: HomeQuery })(async (c, { query }) =>
    c.render("home", {
      initialUrl: query.url,
      initialTitle: query.title,
      initialComment: query.text,
      hasHatena: await getHatenaConnectionStatus(c),
      autoClose: query.ac === "true",
    }),
  ),
);

pages.get(
  "/queue",
  defineHandler(async (c) => c.render("queue", { hasHatena: await getHatenaConnectionStatus(c) })),
);

pages.get(
  "/saved",
  defineHandler(async (c) => c.render("saved", { hasHatena: await getHatenaConnectionStatus(c) })),
);

pages.get(
  "/settings",
  defineHandler({ query: SettingsQuery })(async (c, { query }) =>
    c.render("settings", {
      ...query,
      hasHatena: await getHatenaConnectionStatus(c),
    }),
  ),
);

pages.get(
  "/bookmarks",
  defineHandler({ query: BookmarkListQuery })((c, { query: { page, tag: tags } }) =>
    c.render("bookmarks", {
      page,
      tags,
      hasHatena: () => getHatenaConnectionStatus(c),
      result: defer(() => fetchBookmarks(c, page, tags)),
    }),
  ),
);

pages.get(
  "/bookmarks/tags",
  defineHandler((c) => c.render("bookmark-tags")),
);

pages.get(
  "/bookmarks/detail",
  defineHandler({ query: BookmarkDetailQuery })((c, { query }) =>
    c.render("bookmark-detail", {
      page: query.page,
      tags: query.tag,
      bookmarkUrl: query.url,
      result: defer(() => fetchBookmarkData(c, query.url)),
    }),
  ),
);

pages.get(
  "/search",
  defineHandler({ query: SearchQuery })(async (c, { query: { url: initialUrl } }) => {
    const account = await getSearchAccount(c);
    if (account.gate) {
      return c.render("search", { gate: account.gate });
    }

    const { env } = c;
    const [historyThreads, recentBookmarks, selected] = await Promise.all([
      listChatThreadsForHatenaAccount(account.hatenaId, env.DB),
      listBookmarks({ limit: 5, offset: 0 }, account.bookmarkContext, env),
      initialUrl
        ? buildChatPageContextForUser({
            userId: account.userId,
            url: initialUrl,
            dbBinding: env.DB,
            env,
          })
        : null,
    ]);

    return c.render("search", {
      initialUrl,
      recentBookmarks: recentBookmarks.success ? recentBookmarks.data.bookmarks : [],
      selectedBookmark:
        initialUrl && selected
          ? {
              url: initialUrl,
              title: selected.title || initialUrl,
              comment: selected.context.existingComment || "",
              tags: selected.context.existingTags || [],
              bookmarkedAt: "",
            }
          : undefined,
      historyThreads,
    });
  }),
);

pages.get(
  "/search/histories",
  defineHandler(async (c) => {
    const account = await getSearchAccount(c);
    return c.render(
      "search-histories",
      account.gate
        ? { gate: account.gate }
        : { historyThreads: await listChatThreadsForHatenaAccount(account.hatenaId, c.env.DB) },
    );
  }),
);

pages.get(
  "/search/:sessionId",
  defineHandler({ param: z.object({ sessionId: z.string() }), query: SearchQuery })(
    async (c, { param: { sessionId }, query: { q: query, url: selectedUrl } }) => {
      const account = await getSearchAccount(c);
      if (account.gate) {
        return c.render("search-session", { gate: account.gate });
      }

      const { env } = c;
      const [historyThreads, thread] = await Promise.all([
        listChatThreadsForHatenaAccount(account.hatenaId, env.DB),
        getChatThreadForHatenaAccount(account.hatenaId, sessionId, env.DB),
      ]);
      const effectiveUrl = selectedUrl ?? thread?.url;
      const effectiveQuery = query ?? thread?.query;
      const hasInvalidUrl = !!effectiveUrl && !isPublicHttpUrl(effectiveUrl);

      const { context, title } = await buildChatPageContextForUser({
        userId: account.userId,
        url: hasInvalidUrl ? undefined : effectiveUrl,
        query: effectiveQuery,
        dbBinding: env.DB,
        env,
      });

      return c.render("search-session", {
        sessionId,
        initialQuery: effectiveQuery ?? context.query,
        initialPrompt: !thread && !hasInvalidUrl ? query : undefined,
        selectedUrl: effectiveUrl ?? context.url,
        context,
        initialMessages: thread?.messages ?? [],
        historyThreads,
        title: hasInvalidUrl
          ? "Invalid URL"
          : thread?.title || (effectiveUrl ? title : undefined) || "Search",
        error: hasInvalidUrl ? "Please provide a valid public http/https URL." : undefined,
      });
    },
  ),
);
