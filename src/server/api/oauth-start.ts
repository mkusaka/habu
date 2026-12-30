import { getRequestToken, getAuthorizeUrl, getOAuthStateCookieName } from "@/lib/hatena-oauth";
import { setCookie } from "hono/cookie";
import { createAuth } from "@/lib/auth";
import { defineHandler, getSession } from "@/server/context";
import CryptoJS from "crypto-js";

// Encrypt OAuth state to prevent token fixation attacks
function encryptOAuthState(
  data: {
    token: string;
    tokenSecret: string;
    returnTo?: string;
  },
  secret: string,
): string {
  return CryptoJS.AES.encrypt(JSON.stringify(data), secret).toString();
}

export const GET = defineHandler(async (c) => {
  const request = c.req.raw;
  try {
    // Get DB connection for auth
    const { env } = c;
    const auth = createAuth(env.DB, c.executionCtx);

    // Ensure user has a session (create anonymous user if needed)
    const session = await getSession(c);

    if (!session?.user) {
      // Create anonymous user session
      const { headers } = await auth.api.signInAnonymous({
        headers: request.headers,
        returnHeaders: true,
      });
      c.var.authCookies.push(...headers.getSetCookie());
    }

    // Get consumer credentials from env
    const consumerKey = env.HATENA_CONSUMER_KEY;
    const consumerSecret = env.HATENA_CONSUMER_SECRET;
    const authSecret = env.BETTER_AUTH_SECRET;

    if (!consumerKey || !consumerSecret) {
      console.error("Missing HATENA_CONSUMER_KEY or HATENA_CONSUMER_SECRET in env");
      return Response.json({ error: "Server configuration error" }, { status: 500 });
    }

    if (!authSecret) {
      console.error("Missing BETTER_AUTH_SECRET in env");
      return Response.json({ error: "Server configuration error" }, { status: 500 });
    }

    // Get the callback URL
    const baseUrl = new URL(request.url).origin;
    const callbackUrl = `${baseUrl}/api/habu/oauth/callback`;

    // Get request token from Hatena
    const { token, tokenSecret } = await getRequestToken(callbackUrl, consumerKey, consumerSecret);

    // Get return URL from referer header
    const referer = request.headers.get("referer");
    let returnTo = "/settings"; // Default to settings
    if (referer) {
      const refererUrl = new URL(referer);
      // Only allow internal paths
      if (refererUrl.origin === baseUrl) {
        returnTo = refererUrl.pathname;
      }
    }

    // Encrypt and store OAuth state in httpOnly cookie
    const encryptedState = encryptOAuthState({ token, tokenSecret, returnTo }, authSecret);

    setCookie(c, getOAuthStateCookieName(token), encryptedState, {
      httpOnly: true,
      secure: env.NEXTJS_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 10, // 10 minutes
      path: "/",
    });

    return c.redirect(getAuthorizeUrl(token));
  } catch (error) {
    console.error("OAuth start error:", error);
    return Response.json({ error: "Failed to start OAuth flow" }, { status: 500 });
  }
});
