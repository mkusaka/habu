import { NextRequest } from "next/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fetchMock } from "../test-utils/fetch-mock";
import { GET as callback } from "@/app/api/habu/oauth/callback/route";
import { GET as start } from "@/app/api/habu/oauth/start/route";
import { getSessionWithRecovery } from "@/lib/auth";

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => ({
    env: {
      HATENA_CONSUMER_KEY: "key",
      HATENA_CONSUMER_SECRET: "consumer",
      BETTER_AUTH_SECRET: "test-only",
    },
    ctx: {},
  }),
}));
vi.mock("@/lib/auth", () => ({
  createAuth: () => ({}),
  getSessionWithRecovery: vi.fn().mockResolvedValue({ user: { id: "u" } }),
}));

const ORIGIN = "http://localhost:3000";

beforeAll(() => {
  fetchMock.activate();
  fetchMock.disableNetConnect();
});

afterEach(() => {
  fetchMock.assertNoPendingInterceptors();
});

async function startFlow(token: string) {
  fetchMock
    .get("https://www.hatena.com")
    .intercept({ path: "/oauth/initiate", method: "POST" })
    .reply(200, new URLSearchParams({ oauth_token: token, oauth_token_secret: "s" }).toString());
  const response = await start(new NextRequest(`${ORIGIN}/api/habu/oauth/start`));
  return response.cookies.getAll().map(({ name, value }) => [name, value] as const);
}

function finishFlow(token: string, jar: Map<string, string>) {
  const params = new URLSearchParams({ oauth_token: token, oauth_verifier: "v" });
  return callback(
    new NextRequest(`${ORIGIN}/api/habu/oauth/callback?${params}`, {
      headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; ") },
    }),
  );
}

describe("Hatena OAuth flow", () => {
  it("accepts the first flow's callback after a second flow has started", async () => {
    const jar = new Map([...(await startFlow("first+/==")), ...(await startFlow("second"))]);

    fetchMock
      .get("https://www.hatena.com")
      .intercept({ path: "/oauth/token", method: "POST" })
      .reply(200, "oauth_token=a&oauth_token_secret=b");
    fetchMock
      .get("https://n.hatena.com")
      .intercept({ path: "/applications/my.json", method: "GET" })
      .reply(200, JSON.stringify({ url_name: "example" }));

    // Stop at the session check, which runs only after the state is accepted and exchanged.
    vi.mocked(getSessionWithRecovery).mockResolvedValueOnce(null);
    const response = await finishFlow("first+/==", jar);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/settings?error=not_authenticated`);
  });

  it("rejects a callback token this browser did not start", async () => {
    const jar = new Map(await startFlow("mine"));
    expect(jar.size).toBe(1);

    const response = await finishFlow("someone-elses", jar);
    expect(response.headers.get("location")).toBe(`${ORIGIN}/settings?error=state_missing`);
  });
});
