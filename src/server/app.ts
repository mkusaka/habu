import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { createAuth } from "@/lib/auth";
import * as bookmark from "./api/bookmark";
import * as bookmarks from "./api/bookmarks";
import * as chat from "./api/chat";
import * as disconnect from "./api/disconnect";
import * as meta from "./api/meta";
import * as oauthCallback from "./api/oauth-callback";
import * as oauthStart from "./api/oauth-start";
import * as share from "./api/share";
import * as status from "./api/status";
import * as suggest from "./api/suggest";
import * as tagCleanup from "./api/tag-cleanup";
import * as tagCleanupCandidates from "./api/tag-cleanup-candidates";
import { defineHandler, defineMiddleware, type AppEnv } from "./context";
import { pages } from "./pages";

const app = new Hono<AppEnv>({ strict: false });

app.use(
  defineMiddleware(async (c, next) => {
    c.set("authCookies", []);
    await next();
    for (const cookie of c.var.authCookies) {
      c.header("Set-Cookie", cookie, { append: true });
    }
  }),
);

/** The issues that `defineHandler` puts in `cause` when a request does not match its schema. */
interface ValidationCause {
  issues: { issues: { message: string }[] }[];
}

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    const issue = (error.cause as Partial<ValidationCause> | undefined)?.issues?.[0]?.issues?.[0];
    return c.json({ success: false, error: issue?.message ?? error.message }, error.status);
  }
  console.error("Unhandled error:", error);
  return c.text("Internal Server Error", 500);
});

app.on(
  ["GET", "POST"],
  "/api/auth/*",
  defineHandler((c) => createAuth(c.env.DB, c.executionCtx).handler(c.req.raw)),
);
app.get("/api/habu/bookmark", bookmark.GET);
app.post("/api/habu/bookmark", bookmark.POST);
app.delete("/api/habu/bookmark", bookmark.DELETE);
app.get("/api/habu/bookmarks", bookmarks.GET);
app.post("/api/habu/chat", chat.POST);
app.post("/api/habu/disconnect", disconnect.POST);
app.get("/api/habu/meta", meta.GET);
app.get("/api/habu/oauth/callback", oauthCallback.GET);
app.get("/api/habu/oauth/start", oauthStart.GET);
app.post("/api/share", share.POST);
app.get("/api/habu/status", status.GET);
app.post("/api/habu/suggest", suggest.POST);
app.post("/api/habu/tag-cleanup", tagCleanup.POST);
app.post("/api/habu/tag-cleanup-candidates", tagCleanupCandidates.POST);

app.route("/", pages);

export default app;
