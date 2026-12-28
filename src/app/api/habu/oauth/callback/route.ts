import { NextRequest, NextResponse } from "next/server";
import {
  getAccessToken,
  fetchHatenaUserInfo,
  getOAuthStateCookieName,
  HATENA_OAUTH_SCOPE,
} from "@/lib/hatena-oauth";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getDb } from "@/db/client";
import { hatenaTokens, users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { getSessionWithRecovery } from "@/lib/auth";
import CryptoJS from "crypto-js";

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

export async function GET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const oauthToken = searchParams.get("oauth_token");
    const oauthVerifier = searchParams.get("oauth_verifier");

    if (!oauthToken || !oauthVerifier) {
      return NextResponse.redirect(new URL("/settings?error=missing_params", request.url));
    }

    // Get encrypted OAuth state from cookie
    const stateCookieName = getOAuthStateCookieName(oauthToken);
    const encryptedState = request.cookies.get(stateCookieName)?.value;

    if (!encryptedState) {
      console.warn("OAuth state cookie not found for callback token", {
        otherPendingStates: request.cookies
          .getAll()
          .filter(({ name }) => name.startsWith("habu_oauth_state")).length,
        tokenHasSpace: oauthToken.includes(" "),
      });
      return NextResponse.redirect(new URL("/settings?error=state_missing", request.url));
    }

    // Get env for secrets
    const { env, ctx } = getCloudflareContext();

    // Get credentials from env
    const consumerKey = env.HATENA_CONSUMER_KEY;
    const consumerSecret = env.HATENA_CONSUMER_SECRET;
    const authSecret = env.BETTER_AUTH_SECRET;

    if (!consumerKey || !consumerSecret) {
      console.error("Missing HATENA_CONSUMER_KEY or HATENA_CONSUMER_SECRET in env");
      return NextResponse.redirect(new URL("/settings?error=config_error", request.url));
    }

    if (!authSecret) {
      console.error("Missing BETTER_AUTH_SECRET in env");
      return NextResponse.redirect(new URL("/settings?error=config_error", request.url));
    }

    // Decrypt OAuth state
    const oauthState = decryptOAuthState(encryptedState, authSecret);

    if (!oauthState) {
      return NextResponse.redirect(new URL("/settings?error=state_invalid", request.url));
    }

    const { token: storedToken, tokenSecret, returnTo = "/settings" } = oauthState;

    // Verify that the callback token matches the request token we initiated
    // This prevents token fixation attacks
    if (oauthToken !== storedToken) {
      return NextResponse.redirect(new URL("/settings?error=token_mismatch", request.url));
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
    const session = await getSessionWithRecovery(env.DB, request.headers, ctx);

    if (!session?.user) {
      return NextResponse.redirect(new URL("/settings?error=not_authenticated", request.url));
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
    const response = NextResponse.redirect(
      new URL(`${returnTo}?success=hatena_connected`, request.url),
    );
    response.cookies.delete(stateCookieName);

    return response;
  } catch (error) {
    console.error("OAuth callback error:", error);

    // Check for specific OAuth errors
    const errorMessage = error instanceof Error ? error.message : "";
    if (errorMessage.includes("verifier_invalid")) {
      return NextResponse.redirect(new URL("/settings?error=verifier_invalid", request.url));
    }
    if (errorMessage.includes("token_rejected")) {
      return NextResponse.redirect(new URL("/settings?error=token_rejected", request.url));
    }

    return NextResponse.redirect(new URL("/settings?error=oauth_failed", request.url));
  }
}
