import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const { cloudflareTest, readD1Migrations } = await import("@cloudflare/vitest-pool-workers");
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
      include: ["src/lib/**/*.test.ts", "src/lib/**/*.test.tsx"],
      exclude: ["src/app/bookmarks/tags/*.test.tsx"],
    },
  };
});
