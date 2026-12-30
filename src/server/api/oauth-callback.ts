import {
  getAccessToken,
  fetchHatenaUserInfo,
  getOAuthStateCookieName,
  HATENA_OAUTH_SCOPE,
} from "@/lib/hatena-oauth";
import { getDb } from "@/db/client";
import { hatenaTokens, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { defineHandler, getSession } from "@/server/context";
import CryptoJS from "crypto-js";
import { deleteCookie, getCookie } from "hono/cookie";

// Not trimmed, because both values go into the OAuth signature as they are
const oauthText = z.string().optional().catch(undefined);

const CallbackQuerySchema = z.object({ oauth_token: oauthText, oauth_verifier: oauthText });

// Decrypt OAuth state
function decryptOAuthState(
  encrypted: string,
  secret: string,
): { token: string; tokenSecret: string; returnTo?: string } | null {
  try {
    const decrypted = CryptoJS.AES.decrypt(encrypted, secret).toString(CryptoJS.enc.Utf8);
    return JSON.parse(decrypted);
  } catch {
    return null;
  }
}

export const GET = defineHandler({ query: CallbackQuerySchema })(async (c, { query }) => {
  try {
    const { oauth_token: oauthToken, oauth_verifier: oauthVerifier } = query;

    if (!oauthToken || !oauthVerifier) {
      return c.redirect("/settings?error=missing_params");
    }

    // Get encrypted OAuth state from cookie
    const stateCookieName = getOAuthStateCookieName(oauthToken);
    const encryptedState = getCookie(c, stateCookieName);

    if (!encryptedState) {
      console.warn("OAuth state cookie not found for callback token", {
        otherPendingStates: Object.keys(getCookie(c)).filter((name) =>
          name.startsWith("habu_oauth_state"),
        ).length,
        tokenHasSpace: oauthToken.includes(" "),
      });
      return c.redirect("/settings?error=state_missing");
    }

    // Get env for secrets
    const { env } = c;

    // Get credentials from env
    const consumerKey = env.HATENA_CONSUMER_KEY;
    const consumerSecret = env.HATENA_CONSUMER_SECRET;
    const authSecret = env.BETTER_AUTH_SECRET;

    if (!consumerKey || !consumerSecret) {
      console.error("Missing HATENA_CONSUMER_KEY or HATENA_CONSUMER_SECRET in env");
      return c.redirect("/settings?error=config_error");
    }

    if (!authSecret) {
      console.error("Missing BETTER_AUTH_SECRET in env");
      return c.redirect("/settings?error=config_error");
    }

    // Decrypt OAuth state
    const oauthState = decryptOAuthState(encryptedState, authSecret);

    if (!oauthState) {
      return c.redirect("/settings?error=state_invalid");
    }

    const { token: storedToken, tokenSecret, returnTo = "/settings" } = oauthState;

    // Verify that the callback token matches the request token we initiated
    // This prevents token fixation attacks
    if (oauthToken !== storedToken) {
      return c.redirect("/settings?error=token_mismatch");
    }

    // Exchange for access token
    const { accessToken, accessTokenSecret } = await getAccessToken(
      oauthToken,
      tokenSecret,
      oauthVerifier,
      consumerKey,
      consumerSecret,
    );

    // Fetch Hatena user info to get hatenaId
    const { hatenaId, displayName } = await fetchHatenaUserInfo(
      accessToken,
      accessTokenSecret,
      consumerKey,
      consumerSecret,
    );

    const db = getDb(env.DB);

    // Get current user session
    const session = await getSession(c);

    if (!session?.user) {
      return c.redirect("/settings?error=not_authenticated");
    }

    // Update current user with hatenaId and mark as non-anonymous
    await db
      .update(users)
      .set({
        hatenaId,
        name: displayName || session.user.name,
        isAnonymous: false,
        updatedAt: new Date(),
      })
      .where(eq(users.id, session.user.id));

    // Store Hatena tokens in database (upsert by hatenaId)
    await db
      .insert(hatenaTokens)
      .values({
        hatenaId,
        accessToken,
        accessTokenSecret,
        scope: HATENA_OAUTH_SCOPE,
      })
      .onConflictDoUpdate({
        target: hatenaTokens.hatenaId,
        set: {
          accessToken,
          accessTokenSecret,
          scope: HATENA_OAUTH_SCOPE,
          updatedAt: new Date(),
        },
      });

    // Clear OAuth state cookie and redirect to return URL
    deleteCookie(c, stateCookieName);
    return c.redirect(`${returnTo}?success=hatena_connected`);
  } catch (error) {
    console.error("OAuth callback error:", error);

    // Check for specific OAuth errors
    const errorMessage = error instanceof Error ? error.message : "";
    if (errorMessage.includes("verifier_invalid")) {
      return c.redirect("/settings?error=verifier_invalid");
    }
    if (errorMessage.includes("token_rejected")) {
      return c.redirect("/settings?error=token_rejected");
    }

    return c.redirect("/settings?error=oauth_failed");
  }
});
