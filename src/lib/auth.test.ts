/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { applyD1Migrations, env, type D1Migration } from "cloudflare:test";
import { afterEach, expect, it, vi } from "vitest";
import { createAuth, getSessionWithRecovery } from "./auth";

const DAY_MS = 24 * 60 * 60 * 1000;
const ORIGIN = "http://localhost:3000";
const { DB, TEST_MIGRATIONS } = env as unknown as {
  DB: D1Database;
  TEST_MIGRATIONS: D1Migration[];
};

afterEach(() => {
  vi.useRealTimers();
});

it("Drizzle schema has every column Better Auth requires", async () => {
  const { checkSchema } = await createAuth({} as D1Database).$context;

  expect(checkSchema).toBeDefined();
  expect(await checkSchema?.()).toBeUndefined();
});

it("keeps a session alive past 7 days when pages load before API calls", async () => {
  await applyD1Migrations(DB, TEST_MIGRATIONS);
  vi.useFakeTimers({ toFake: ["Date"] });

  const jar = new Map<string, { value: string; expiresAt: number }>();
  const cookie = () =>
    [...jar]
      .filter(([, { expiresAt }]) => expiresAt > Date.now())
      .map(([name, { value }]) => `${name}=${value}`)
      .join("; ");
  const callAuth = async (path: string, init?: RequestInit) => {
    const response = await createAuth(DB).handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        ...init,
        headers: { cookie: cookie(), origin: ORIGIN },
      }),
    );
    for (const header of response.headers.getSetCookie()) {
      const [, name, value] = header.match(/^([^=]+)=([^;]*)/)!;
      const maxAge = Number(header.match(/max-age=(\d+)/i)?.[1]);
      jar.set(name, { value, expiresAt: Date.now() + maxAge * 1000 });
    }
    return response;
  };

  const signIn = await callAuth("/sign-in/anonymous", { method: "POST" });
  expect(signIn.status).toBe(200);

  for (let day = 1; day <= 10; day++) {
    vi.setSystemTime(Date.now() + DAY_MS);
    // Server components read the session first but cannot write cookies
    expect(
      await getSessionWithRecovery(DB, { cookie: cookie() }),
      `page, day ${day}`,
    ).not.toBeNull();
    expect(await (await callAuth("/get-session")).json(), `API, day ${day}`).not.toBeNull();
  }
});
