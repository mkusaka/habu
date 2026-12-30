import { execSync } from "node:child_process";
import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import babel from "@rolldown/plugin-babel";
import { serwist } from "@serwist/vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Get git SHA at build time
// WORKERS_CI_COMMIT_SHA: Cloudflare Workers Builds
// CF_PAGES_COMMIT_SHA: Cloudflare Pages (fallback)
process.env.VITE_GIT_SHA = (() => {
  const cfSha = process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA;
  if (cfSha) {
    return cfSha.slice(0, 7);
  }
  try {
    return execSync("git rev-parse --short HEAD").toString().trim();
  } catch {
    return "unknown";
  }
})();

const clientDir = path.resolve(import.meta.dirname, "dist/client");

export default defineConfig({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    cloudflare(),
    serwist({
      swSrc: "src/sw.ts",
      swDest: path.join(clientDir, "sw.js"),
      swUrl: "/sw.js",
      globDirectory: clientDir,
      globPatterns: ["assets/**/*.{js,css}", "*.{png,svg,ico}"],
      injectionPoint: "self.__SW_MANIFEST",
      rollupFormat: "iife",
    }),
  ],
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  server: { port: 3000 },
  preview: { port: 3000 },
});
