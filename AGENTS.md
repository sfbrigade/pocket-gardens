# Pocket Gardens

Use [GLOSSARY.md](./GLOSSARY.md) for domain terms and [docs/adr/](./docs/adr/) for recorded architectural decisions.

## Context
- **Rollout proportionality**: Currently pre-launch (zero to low dev-only users). Prefer direct one-step schema/code cleanups over speculative multi-release compatibility shims unless explicitly requested.
- **Field use**: Primarily used on phones outdoors with spotty cellular connections; design for low bandwidth and offline/PWA resilience.
- **Runtime**: Node 26 (`Dockerfile` / CI) and PostgreSQL 18.7 (`compose.yml`).
- **Designs & mockups**: Implement UI designs using this repo's React, Mantine, Better Auth, and Fastify/Prisma stack rather than copying raw HTML/CSS or mock auth/storage scaffolding.

## Commands
Run lint and focused tests first before full suites, builds, or browser/Docker checks.
- Lint: `npm run lint:check` (auto-fix: `npm run lint`)
- Client single Node test: `node --test client/test/<file>.test.js`
- Client single UI test: `npm run test:ui -w client -- test/<file>.test.jsx`
- Client full suite / build: `npm test -w client` / `npm run build -w client`
- Server single test: `NODE_ENV=test node --test server/test/<path>.test.js` (integration tests require Docker)
- Server full suite: `npm test -w server` (requires Docker/Testcontainers; takes several minutes)
- Prisma client & server TypeScript build: `npm run prisma:generate -w server` after editing `server/prisma/schema.prisma` or `server/emails/*.tsx` (compiles Prisma client and React Email templates into `server/dist/`; prefix `DATABASE_URL=test` in worktrees without `server/.env`)

## Non-Obvious Conventions
- **Client imports**: Use Vite aliases (`src/...`, `components/...`) consistently in `.jsx` files (including `.module.css` imports) instead of parent-relative `../../` paths, but keep relative paths in pure `.js` modules imported by `node --test` (Node ESM does not resolve Vite aliases).
- **Client styling**: Prefer Mantine components, style props, and theme defaults (`client/src/AppTheme.js`) before writing custom CSS. Reach for co-located `*.module.css` (using `--garden-*` tokens and `$mantine-breakpoint-*` mixins) only when Mantine props cannot express the styling cleanly. Put cross-screen shared form styles in `client/src/GardenForms.module.css` rather than cross-importing another feature's CSS Module, and never pass a whole CSS Module object into Mantine `classNames={classes}` (map explicit slot keys only). Avoid static inline `style={{}}` objects, `.mantine-*` selector overrides, and global CSS (except for third-party DOM or document-level rules like `@page` that CSS Modules cannot scope).
- **Client state, data & routing**: Prefer declarative React Router layout guards, `useSearchParams`, co-located TanStack Query `queryOptions` factories, `useHead`, and `ApiError` via `client/src/Api.js`. Avoid `useEffect` for derived state or event-driven logic (reserve it for synchronizing with external DOM/browser/map APIs). Scope query keys by viewer/role when payloads differ, and apply `accountSignal` only on actual cache-writing paths. Keep draft persistence aligned across forms (including staff admin forms) using simple shared draft helpers rather than one-off multi-tab reconciliation layers.
- **SSR**: Client routes are server-rendered in production (`client/src/entry-server.jsx`); guard browser-only APIs (`window`, `document`, `sessionStorage`) outside render.
- **Server**: Prefer Better Auth's built-in plugins and hooks over custom auth flows or patching internals. Use plain Zod schemas and pure functions over class wrappers, throw `ValidationError`, use `StatusCodes` with explicit `return reply.code(...).send(...)`, log with `request.log` instead of `console.error`, and preserve `Cache-Control: private, no-store` on private, archived, and viewer-scoped responses (ADR 0008). Keep UUIDs as canonical PKs/URLs, and exclude archived gardens from public lists/related queries.
- **Docs & comments**: Put API details in Fastify OpenAPI schemas, durable architectural/domain/visibility decisions in short `docs/adr/NNNN-*.md` files, and domain terms in `GLOSSARY.md`—do not add endpoint catalogs, implementation walkthroughs, or one-time migration notes to `README.md`, `docs/authentication.md`, or `docs/dokku.md`. Keep comments only for non-obvious *why*.
- **Reuse and encapsulation** — Prefer extending or simplifying a well-fitting abstraction before replacing it or adding a parallel implementation. Judge simplicity across the entire call chain, including callers. Preserve useful encapsulation and existing behavior unless intentionally changing them. Prefer installed libraries and framework APIs over custom wrappers, new dependencies, or one-off implementations. Avoid copying flawed legacy patterns for consistency.
- **Tests** — Write lean tests that actually fail when real behavior breaks—avoid testing built-in framework/browser APIs (`Intl`, Zod, Mantine), "removed feature is still absent" checks, or permanent test suites for one-time migrations (verify migration SQL directly during implementation instead).

## Boundaries (Don't Touch / Ask First)
- Do not edit already-applied migrations in `server/prisma/migrations/` or generated output in `server/prisma/generated/`, `server/dist/`, and `client/dist/`.
- Never touch real/production databases, secrets, or deploy configurations without explicit approval.
- Stay strictly within task/branch scope: only modify touched lines (no drive-by refactors or unsolicited cleanup of untouched legacy styling in edited files).
