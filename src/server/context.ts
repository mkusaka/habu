import type { Context } from "hono";
import { createFactory } from "hono/factory";
import { getSessionWithRecovery } from "@/lib/auth";
import { validateSameOrigin } from "@/lib/same-origin";

export interface AppEnv {
  Bindings: CloudflareEnv;
  Variables: {
    /** Set-Cookie values from Better Auth server calls; app.ts adds them to the response. */
    authCookies: string[];
  };
}

export type AppContext = Context<AppEnv>;

export const { defineHandler, defineMiddleware } = createFactory<AppEnv>();

/** Rejects requests that a page of another site sent. */
export const sameOrigin = defineMiddleware(async (c, next) => {
  const error = validateSameOrigin(c.req.raw);
  if (error) {
    return c.json({ success: false, error }, 403);
  }
  await next();
});

export function getSession(c: AppContext) {
  return getSessionWithRecovery(c.env.DB, c.req.raw.headers, c.executionCtx, (headers) =>
    c.var.authCookies.push(...headers.getSetCookie()),
  );
}
