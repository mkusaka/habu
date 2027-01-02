/// <reference types="@cloudflare/vitest-plugin/types" />
import {
  applyD1Migrations,
  createExecutionContext,
  env as testEnv,
  type D1Migration,
} from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import app from "./app";

const ORIGIN = "http://localhost";
const SECRET = "hatena-token-secret";
const { DB, TEST_MIGRATIONS } = testEnv as unknown as {
  DB: D1Database;
  TEST_MIGRATIONS: D1Migration[];
};
const env = {
  DB,
  ASSETS: { fetch: async () => new Response('<body><div id="app"></div></body>') },
  BETTER_AUTH_SECRET: "test-only",
  HATENA_CONSUMER_KEY: "key",
  HATENA_CONSUMER_SECRET: "consumer",
};

const PAGES = {
  "/": "home",
  "/queue": "queue",
  "/saved": "saved",
  "/settings": "settings",
  "/bookmarks": "bookmarks",
  "/bookmarks/detail?url=https%3A%2F%2Fexample.com%2F": "bookmark-detail",
  "/bookmarks/tags": "bookmark-tags",
  "/search": "search",
  "/search/histories": "search-histories",
  "/search/some-session": "search-session",
};

interface PageData {
  component: string;
  props: Record<string, unknown>;
  deferredProps?: Record<string, string[]>;
}

const cookies = new Map<string, string>();

async function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("cookie", [...cookies].map(([name, value]) => `${name}=${value}`).join("; "));
  const response = await app.request(path, { ...init, headers }, env, createExecutionContext());
  for (const header of response.headers.getSetCookie()) {
    const [, name, value] = header.match(/^([^=]+)=([^;]*)/)!;
    cookies.set(name, value);
  }
  return response;
}

async function visit(path: string, headers: Record<string, string> = {}) {
  const response = await request(path, {
    headers: { "X-Inertia": "true", "X-Inertia-Version": "dev", ...headers },
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toContain(SECRET);
  return JSON.parse(text) as PageData;
}

async function signIn() {
  const response = await request("/api/auth/sign-in/anonymous", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: "{}",
  });
  expect(response.status).toBe(200);
  return ((await response.json()) as { user: { id: string } }).user.id;
}

async function connectHatena(userId: string) {
  const now = Date.now();
  await DB.batch([
    DB.prepare(
      "INSERT INTO hatena_tokens (hatena_id, access_token, access_token_secret, scope, created_at, updated_at) VALUES ('someone', ?1, ?1, 'read_public', ?2, ?2)",
    ).bind(SECRET, now),
    DB.prepare("UPDATE users SET hatena_id = 'someone' WHERE id = ?").bind(userId),
  ]);
}

const countTokens = () =>
  DB.prepare("SELECT count(*) AS count FROM hatena_tokens").first<number>("count");

beforeAll(async () => {
  await applyD1Migrations(DB, TEST_MIGRATIONS);
});

beforeEach(async () => {
  cookies.clear();
  await DB.batch([DB.prepare("DELETE FROM users"), DB.prepare("DELETE FROM hatena_tokens")]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("pages", () => {
  it.each(Object.entries(PAGES))("%s is an HTML page with its data", async (path, component) => {
    const response = await request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("cache-control")).toBe("private, no-store");

    const html = await response.text();
    const json = html.match(/<script data-page="app" type="application\/json">(.*?)<\/script>/)![1];
    expect(JSON.parse(json)).toMatchObject({ component, url: path });
  });

  it("keeps query values from escaping the page data", async () => {
    const title = "</script><script>alert(1)</script> $& $`";
    const html = await (await request(`/?title=${encodeURIComponent(title)}`)).text();
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    const json = html.match(/<script data-page="app" type="application\/json">(.*?)<\/script>/)![1];
    expect(JSON.parse(json).props.initialTitle).toBe(title);
  });

  it("asks for a reload when the client is from another deployment", async () => {
    const response = await request("/queue", {
      headers: { "X-Inertia": "true", "X-Inertia-Version": "older" },
    });
    expect(response.status).toBe(409);
    expect(response.headers.get("X-Inertia-Location")).toBe(`${ORIGIN}/queue`);
  });

  it("closes search pages until Hatena is connected", async () => {
    const searchPages = ["/search", "/search/histories", "/search/some-session"];
    for (const path of searchPages) {
      expect((await visit(path)).props).toEqual({ gate: "signed-out" });
    }
    await signIn();
    for (const path of searchPages) {
      expect((await visit(path)).props).toEqual({ gate: "no-hatena" });
    }
  });

  it("shows a connected account without its tokens", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response("denied", { status: 401 }),
    );
    await connectHatena(await signIn());

    for (const [path, component] of Object.entries(PAGES)) {
      const page = await visit(path);
      expect(page.component).toBe(component);
      expect(page.props.gate).toBeUndefined();
      if ("hasHatena" in page.props) {
        expect(page.props.hasHatena).toBe(true);
      }
    }
  });

  it("loads bookmarks after the page itself", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response("denied", { status: 401 }));
    await connectHatena(await signIn());

    const page = await visit("/bookmarks?page=2&tag=a&tag=b");
    expect(page.props).toEqual({ page: 2, tags: ["a", "b"], hasHatena: true });
    expect(page.deferredProps).toEqual({ default: ["result"] });
    expect(fetchSpy).not.toHaveBeenCalled();

    const partial = await visit("/bookmarks?page=2&tag=a&tag=b", {
      "X-Inertia-Partial-Component": "bookmarks",
      "X-Inertia-Partial-Data": "result",
    });
    expect(partial.props).toEqual({
      result: { success: false, error: expect.stringContaining("401") },
    });
  });
});

describe("Hatena connection", () => {
  it("signs a new visitor in when the OAuth flow starts", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response("oauth_token=t&oauth_token_secret=s&oauth_callback_confirmed=true"),
    );
    const response = await request("/api/habu/oauth/start");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("oauth_token=t");

    expect(await (await request("/api/habu/status")).json()).toMatchObject({
      authenticated: true,
      hasHatena: false,
    });
  });

  it("disconnects only for requests from this site", async () => {
    await connectHatena(await signIn());

    const crossSite = await request("/api/habu/disconnect", {
      method: "POST",
      headers: { origin: "https://evil.example" },
    });
    expect(crossSite.status).toBe(403);
    expect(await countTokens()).toBe(1);

    const response = await request("/api/habu/disconnect", {
      method: "POST",
      headers: { origin: ORIGIN },
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/settings?success=hatena_disconnected");
    expect(await countTokens()).toBe(0);
    expect((await visit("/settings")).props.hasHatena).toBe(false);
  });
});

describe("request validation", () => {
  const URL_REQUIRED = "URL is required";
  const URL_INVALID = "Invalid URL format";
  const message = { id: "m", role: "user", parts: [{ type: "text", text: "hi" }] };
  const update = { sourceTag: "a", action: "update" };

  it.each([
    ["GET", "bookmark", undefined, URL_REQUIRED],
    ["GET", "bookmark?url=", undefined, URL_REQUIRED],
    ["GET", "meta?url=nope", undefined, URL_INVALID],
    ["DELETE", "bookmark?url=nope", undefined, URL_INVALID],
    ["POST", "bookmark", "{", "Malformed JSON in request body"],
    ["POST", "bookmark", {}, URL_REQUIRED],
    ["POST", "bookmark", { url: "https://example.com/", comment: 1 }, "expected string"],
    ["POST", "suggest?stream=1", { url: "nope" }, URL_INVALID],
    ["POST", "chat", { message, context: {} }, "Session ID is required"],
    ["POST", "chat", { id: "t", context: {} }, "Latest message is required"],
    ["POST", "chat", { id: "t", context: {}, message: { ...message, role: "system" } }, "user"],
    ["POST", "chat", { id: "t", context: {}, message: { ...message, parts: "hi" } }, "message"],
    ["POST", "tag-cleanup", { mappings: [] }, "preview"],
    ["POST", "tag-cleanup", { mode: "apply", mappings: [update] }, "targetTag is required for a"],
    [
      "POST",
      "tag-cleanup",
      { mode: "apply", mappings: [1, 2].map(() => ({ sourceTag: "a", action: "delete" })) },
      "Duplicate source tag: a",
    ],
  ])("rejects %s %s with %j", async (method, path, body, error) => {
    const response = await request(`/api/habu/${path}`, {
      method,
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: body && (typeof body === "string" ? body : JSON.stringify(body)),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      success: false,
      error: expect.stringContaining(error),
    });
  });

  it.each([
    ["bookmark", { url: "https://example.com/" }],
    ["suggest", { url: "https://example.com/", userContext: "x" }],
    ["chat", { id: "t", trigger: "submit-message", message, context: { metadata: {} } }],
    ["chat", { id: "t", trigger: "regenerate-message", context: {} }],
    ["tag-cleanup", { mode: "preview", mappings: [{ ...update, targetTag: "b" }] }],
  ])("lets a valid %s request reach the sign-in check", async (path, body) => {
    const response = await request(`/api/habu/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(401);
  });

  it("checks the origin before the body", async () => {
    const response = await request("/api/habu/bookmark", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: "{}",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ success: false, error: "Invalid origin" });
  });

  it("opens pages whose query is broken", async () => {
    expect((await visit("/bookmarks?page=abc&tag=+a+&tag=a")).props).toMatchObject({
      page: 1,
      tags: ["a"],
    });
    expect((await visit("/bookmarks/detail?page=-3&url=a&url=b")).props).toMatchObject({
      page: 1,
      bookmarkUrl: "",
    });
  });
});

it("turns a shared URL into a prefilled save form", async () => {
  const response = await request("/api/share", {
    method: "POST",
    body: new URLSearchParams({ text: "https://example.com/?utm_source=a", title: "T" }),
  });
  expect(response.status).toBe(303);
  const location = new URL(response.headers.get("location")!);
  expect(location.pathname).toBe("/");
  expect(Object.fromEntries(location.searchParams)).toEqual({
    ac: "true",
    url: "https://example.com/",
    title: "T",
  });
});
