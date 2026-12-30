import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const { cloudflareTest, readD1Migrations } = await import("@cloudflare/vitest-plugin");
  const migrations = await readD1Migrations(path.resolve(__dirname, "drizzle"));

  return {
    plugins: [
      cloudflareTest({
        miniflare: {
          compatibilityDate: "2025-11-23",
          compatibilityFlags: ["nodejs_compat"],
          d1Databases: ["DB"],
          bindings: { TEST_MIGRATIONS: migrations },
        },
      }),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
    test: {
      include: ["src/{lib,server}/**/*.test.{ts,tsx}"],
      // app.onError handles these, but one microtask too late for the Workers runtime
      onUnhandledError: (error: { status?: number; cause?: unknown }) =>
        !(error.status === 400 && JSON.stringify(error.cause)?.includes('"slot"')),
    },
  };
});
