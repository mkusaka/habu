# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

habu is a PWA (Progressive Web App) for quickly saving bookmarks to Hatena Bookmark with offline-first support. It uses IndexedDB for local queueing and syncs with Hatena's API using OAuth 1.0a authentication.

## Key Architecture Decisions

### Deployment & Runtime
- **Platform**: Cloudflare Workers (`@cloudflare/vite-plugin`)
- **Framework**: Hono + Inertia (`@hono/inertia`) on the server, React 19 on the client, built with Vite. Pages render in the browser only (no SSR)
- **Database**: Cloudflare D1 (SQLite) for auth, IndexedDB (Dexie.js) for client-side queue
- **Authentication**: Better Auth with anonymous plugin (stateless session using JWE)
- **OAuth**: Custom OAuth 1.0a implementation for Hatena (using oauth-1.0a + CryptoJS for HMAC-SHA1)

### State Management Pattern
The app is completely **stateless on the server** - user sessions and OAuth tokens are stored in encrypted JWE cookies (Better Auth's `cookieCache`). Cloudflare D1 stores Better Auth tables but the primary data flow is:

1. User shares/adds bookmark → saved to IndexedDB queue (client-side)
2. Background sync sends queued items to `/api/habu/bookmark`
3. Server signs OAuth request using tokens from session cookie
4. Hatena API creates bookmark
5. Client updates queue status

### OAuth Flow (Hatena)
Hatena uses OAuth 1.0a with specific requirements:
- **Request token**: Must include `scope=read_public,read_private,write_public` in signature calculation AND body (but NOT in Authorization header)
- **Access token**: `oauth_verifier` must be in signature but sent ONLY in body
- **API requests**: Use `createSignedRequest()` from `src/lib/hatena-oauth.ts`
- Tokens are stored in D1 `hatena_tokens` table, linked to Better Auth users
- **Scopes**: `read_public` (public bookmarks), `read_private` (private bookmarks + tags list), `write_public` (create/edit)

### Client Storage (IndexedDB)
- Database: `HabuDatabase` in `src/lib/queue-db.ts`
- Table: `bookmarks` with fields: id, url, title, comment, status, createdAt, updatedAt, retryCount, nextRetryAt, lastError
- Status flow: `queued` → `sending` → `done` or `error`
- Retry logic: exponential backoff (1min, 5min, 15min, up to 60min)

## Development Commands

```bash
# Development
pnpm install              # Install dependencies
pnpm dev                  # Start dev server (localhost:3000)
pnpm lint                 # Run ESLint

# Database (D1)
pnpm db:generate          # Generate Drizzle migrations from schema
pnpm db:migrate:local     # Apply migrations to local D1 (wrangler dev)
pnpm db:migrate:remote    # Apply migrations to production D1

# Deployment
pnpm preview              # Build + preview locally with Cloudflare Workers
pnpm deploy               # Deploy to Cloudflare Workers
pnpm upload               # Build and upload (no preview)

# Cloudflare
pnpm cf-typegen           # Generate CloudflareEnv types from wrangler.toml
```

## Environment Variables

Required in `.dev.vars` (local) and Cloudflare secrets (production):
- `NEXTJS_ENV`: `development` or `production`
- `BETTER_AUTH_SECRET`: Random string for session encryption
- `HATENA_CONSUMER_KEY`: From https://www.hatena.ne.jp/oauth/develop
- `HATENA_CONSUMER_SECRET`: From Hatena OAuth app

For AI-powered suggestions (`/api/habu/suggest`):
- `BROWSER_RENDERING_ACCOUNT_ID`: Your Cloudflare account ID (note: `CF_*` and `CLOUDFLARE_*` prefixes are reserved by Wrangler)
- `BROWSER_RENDERING_API_TOKEN`: API token with Browser Rendering permissions
- `OPENAI_API_KEY`: OpenAI API key for AI generation and moderation

Set production secrets with:
```bash
wrangler secret put BETTER_AUTH_SECRET
wrangler secret put HATENA_CONSUMER_KEY
wrangler secret put HATENA_CONSUMER_SECRET
wrangler secret put BROWSER_RENDERING_ACCOUNT_ID
wrangler secret put BROWSER_RENDERING_API_TOKEN
wrangler secret put OPENAI_API_KEY
```

## Important Implementation Details

### Better Auth + Cloudflare D1
- Auth instance is created per-request in API routes via `createAuth(env.DB)` (see `src/lib/auth.ts:10`)
- D1 binding must be passed from Cloudflare Workers env
- Session cookies use JWE encryption (7-day expiry, auto-refresh)
- Anonymous plugin allows guest users to create sessions before OAuth

### PWA Features
- Web Share Target: `/api/share` receives shared URLs from mobile browsers
- Service Worker: `src/sw.ts` (Serwist-based, `vite build` emits `/sw.js`; registered in production builds only)
- Manifest: `public/manifest.json` defines share_target configuration
- Offline support: All bookmarks saved locally first, synced when online

### Background Sync
- Client-side sync runs every 30 seconds (see `src/lib/queue-sync.ts:78`)
- Also triggers on: page visibility change, online event, after adding bookmark
- Uses fetch with `credentials: 'include'` to send session cookies

### Pages
- `src/server/pages.ts` loads the props of each page and calls `c.render("<name>", props)`; `src/pages/<name>.tsx` is its component
- Props are sent to the browser as JSON: use no `Date`, and never include tokens
- Slow Hatena API data is a `defer()` prop, shown with `<Deferred>`; refresh it with `router.reload({ only: ["result"] })`
- The Worker inserts the page data into the built `index.html`, which also holds the static `<head>`

### API Routes Structure
Registered in `src/server/app.ts`, handlers in `src/server/api/`.
- Write handlers with `defineHandler` from `src/server/context.ts`, and return plain values for successful JSON
- Validate every `json` / `form` / `query` / `param` input with a zod schema: `defineHandler({ json: Schema })(sameOrigin, async (c, { json }) => ...)`. Shared schemas are in `src/server/schemas.ts`
- `app.onError` turns a failed schema into `400 { success: false, error: "<first message>" }`. Page queries use `.catch()` instead, so a broken link still opens
- Put `sameOrigin` before handlers that change data
- `/api/auth/*`: Better Auth endpoints (sign-in, session, etc.)
- `/api/habu/oauth/start`: Initiates Hatena OAuth flow
- `/api/habu/oauth/callback`: Handles OAuth callback, stores tokens
- `/api/habu/bookmark`: Creates bookmark on Hatena (with optional AI-generated summary+tags when no comment provided)
- `/api/habu/status`: Checks if user has connected Hatena
- `/api/share`: Web Share Target endpoint (POST)

### AI-Powered Suggestions
When `/api/habu/bookmark` is called without a comment:
1. Cloudflare Browser Rendering fetches page content as Markdown
2. Hatena API fetches user's existing tags
3. OpenAI gpt-6-luna generates summary (Japanese, max 100 chars) and tags (page language, max 10)
4. Formatted as `[tag1][tag2]summary` and sent to Hatena

Requires environment variables: `BROWSER_RENDERING_ACCOUNT_ID`, `BROWSER_RENDERING_API_TOKEN`, `OPENAI_API_KEY`

## Testing Hatena OAuth Locally

1. Register OAuth app at https://www.hatena.ne.jp/oauth/develop
2. Set callback URL to `http://localhost:3000/api/habu/oauth/callback`
3. Copy credentials to `.dev.vars`
4. Run `pnpm dev` and test at http://localhost:3000/settings

## Database Schema

Better Auth tables: `users`, `sessions`, `accounts`, `verifications`
Custom table: `hatena_tokens` (userId, accessToken, accessTokenSecret, scope)

Schema location: `src/db/schema.ts`
Migrations: `drizzle/` directory

## Path Aliases

- `@/*` → `src/*` (configured in tsconfig.json)

## UI Components

Built with shadcn/ui + Tailwind CSS v4:
- Components in `src/components/ui/`
- shadcn config: `components.json`
- Custom components: `background-sync.tsx`, `auto-save-toggle.tsx`, `sw-register.tsx`

## shadcn/ui Working Rules

When working on UI in this repo, prefer reusing shadcn/ui components from `src/components/ui/` and avoid adding unnecessary hand-written `div` / `span` / `label` markup.

### Guidelines

- Before creating a new UI pattern, check whether an existing shadcn/ui component can express it.
- Before adding a component, check `pnpm dlx shadcn@latest docs <component>` and only use `pnpm dlx shadcn@latest add <component>` when it is actually needed.
- Do not overwrite existing files under `src/components/ui/*` without reviewing the diff first.

### Prefer These Components In This Repo

- Empty states: `Empty`
- Error or warning states: `Alert`
- Tags and small status chips: `Badge`
- List pagination: `Pagination`
- Isolated scroll regions: `ScrollArea`
- Form rows: `Field`, `FieldLabel`, `FieldDescription`, `FieldError`
- Input wrappers: `InputGroup`, `InputGroupInput`, `InputGroupTextarea`

### Implementation Rules

- Do not hand-compose forms with `Label` + `Input` by default. Prefer `Field`.
- When using `InputGroup`, do not place raw `Input` / `Textarea` inside it. Use `InputGroupInput` / `InputGroupTextarea`.
- Do not add new custom banners or empty cards for error and empty states before checking whether `Empty` / `Alert` should be used.
- Do not hand-style tag chips first. Use `Badge`.
- Prefer `ScrollArea` for simple list scrolling. If the scroll container has behavioral constraints such as being the scroll parent for a virtualizer, keeping a custom scroll container is acceptable.
- Do not force component replacement for app-shell-level scrolling such as the root layout scroll area.

### Already Standardized In This Repo

- Empty and alert states in bookmarks / queue / chat / search history
- Bookmark tag chips and bookmark list pagination
- Field primitives in search panel, save form, and bookmark edit form
- Scroll areas for list preview and debug panels
- Toggle rows in settings

## Common Pitfalls

1. **OAuth signature failures**: Ensure all parameters in `data` are included in signature (oauth-1.0a library requirement)
2. **Missing D1 binding**: Always pass `env.DB` to `createAuth()` in API routes
3. **Session cookies**: Read sessions with `getSession(c)` from `src/server/context.ts`. For other `auth.api.*` calls, pass `returnHeaders: true` and push the `Set-Cookie` values to `c.var.authCookies`, or the browser never gets them
4. **IndexedDB version changes**: Must increment version in `HabuDatabase.constructor()` and add upgrade path
5. **Service worker caches**: Full page, Inertia JSON, and partial responses share one URL, so `src/sw.ts` keeps them in separate caches
