import { createInertiaApp, router, type ResolvedComponent } from "@inertiajs/react";
import { AppLayout } from "@/components/app-layout";
import SavedPage from "@/pages/saved";
import "./globals.css";

const pages = import.meta.glob<{ default: ResolvedComponent }>([
  "./pages/*.tsx",
  "!./pages/saved.tsx",
]);

// Offline, the service worker may hold only the HTML of a page. A document load can still open it.
// Partial reloads request the current URL, and their pages show the failure themselves.
router.on("networkError", ({ detail: { error } }) => {
  if (!("url" in error) || typeof error.url !== "string") return;
  const url = new URL(error.url, location.href);
  // Two spellings of one query must not count as another page, or the document would load forever
  const samePage =
    url.pathname === location.pathname &&
    url.searchParams.toString() === new URLSearchParams(location.search).toString();
  if (!samePage && !url.pathname.startsWith("/api/")) location.assign(url);
});

void createInertiaApp({
  // Saving shows this page without a server request, so it must not wait for a chunk either
  resolve: async (name) =>
    name === "saved" ? SavedPage : (await pages[`./pages/${name}.tsx`]()).default,
  layout: () => AppLayout,
});
