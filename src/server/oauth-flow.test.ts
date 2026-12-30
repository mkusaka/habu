import { createExecutionContext } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { fetchMock } from "../test-utils/fetch-mock";
import { getSessionWithRecovery } from "@/lib/auth";
import app from "./app";

vi.mock("@/lib/auth", () => ({
  createAuth: () => ({}),
  getSessionWithRecovery: vi.fn().mockResolvedValue({ user: { id: "u" } }),
}));

const ENV = {
  HATENA_CONSUMER_KEY: "key",
  HATENA_CONSUMER_SECRET: "consumer",
  BETTER_AUTH_SECRET: "test-only",
};

const get = (path: string, headers?: HeadersInit) =>
  app.request(path, { headers }, ENV, createExecutionContext());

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
  const response = await get("/api/habu/oauth/start");
  return response.headers
    .getSetCookie()
    .map((header) => header.match(/^([^=]+)=([^;]*)/)!.slice(1, 3) as [string, string]);
}

function finishFlow(token: string, jar: Map<string, string>) {
  const params = new URLSearchParams({ oauth_token: token, oauth_verifier: "v" });
  return get(`/api/habu/oauth/callback?${params}`, {
    cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
  });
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
    expect(response.headers.get("location")).toBe("/settings?error=not_authenticated");
  });

  it("rejects a callback token this browser did not start", async () => {
    const jar = new Map(await startFlow("mine"));
    expect(jar.size).toBe(1);

    const response = await finishFlow("someone-elses", jar);
    expect(response.headers.get("location")).toBe("/settings?error=state_missing");
  });
});
