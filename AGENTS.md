# Pocket Gardens

Use [GLOSSARY.md](./GLOSSARY.md) for domain terms and [docs/adr/](./docs/adr/) for recorded architectural decisions.

## Context
- **Pre-launch**: No active production users yet, though volunteer and garden records have been imported from Airtable. Match safeguards and migration complexity to this stage—avoid speculative multi-release compatibility shims.
- **Field use**: Primarily used on phones outdoors with spotty cellular connections (with future offline PWA support in mind).
- **Designs & mockups**: Implement UI designs using this repo's React, Mantine, Better Auth, and Fastify/Prisma stack rather than copying raw HTML/CSS or mock auth/storage scaffolding.

## Commands
Run lint and focused tests first before full suites, builds, or browser/Docker checks.
- Lint: `npm run lint:check` (auto-fix: `npm run lint`)
- Client single Node test: `node --test client/test/<file>.test.js`
- Client single UI test: `npm run test:ui -w client -- test/<file>.test.jsx`
- Client full suite / build: `npm test -w client` / `npm run build -w client`
- Server single test: `NODE_ENV=test node --test server/test/<path>.test.js` (integration tests require Docker)
- Server full suite: `npm test -w server` (requires Docker/Testcontainers; takes several minutes)
- Prisma client & server typecheck: `npm run prisma:generate -w server` after editing `server/prisma/schema.prisma` (prefix `DATABASE_URL=test` in worktrees without `server/.env`)

## Non-Obvious Conventions
- **Client imports**: Use Vite aliases (`src/...`, `components/...`) consistently in `.jsx` files instead of parent-relative `../../` paths, but keep relative paths in pure `.js` modules imported by `node --test` (Node ESM does not resolve Vite aliases).
- **Client styling**: Prefer Mantine components, style props, and theme defaults (`client/src/AppTheme.js`) before writing custom CSS. Reach for co-located `*.module.css` (using `--garden-*` tokens and `$mantine-breakpoint-*` mixins, `md = 62em`) only when Mantine props cannot express the styling cleanly. Avoid static inline `style={{}}` objects, `.mantine-*` selector overrides, and global CSS (except for third-party DOM or document-level rules like `@page` that CSS Modules cannot scope).
- **Client data & routing**: Prefer declarative React Router layout guards, `useSearchParams`, co-located TanStack Query `queryOptions` factories, `useHead`, and `ApiError` via `client/src/Api.js`.
- **SSR**: Client routes are server-rendered in production (`client/src/entry-server.jsx`); guard browser-only APIs (`window`, `document`, `sessionStorage`) outside render.
- **Server**: Prefer Better Auth's built-in plugins and hooks over custom auth flows or patching internals. Use plain Zod schemas and pure functions over class wrappers, throw `ValidationError`, use `StatusCodes` with explicit `return reply.code(...).send(...)`, and log with `request.log` instead of `console.error`.
- **Simplicity & quality**: Prefer already-installed libraries and framework APIs over custom wrappers or one-off abstractions. Do not copy flawed legacy patterns just for consistency. Keep comments only for non-obvious *why*, and write tests that actually fail when behavior breaks.

## Boundaries (Don't Touch / Ask First)
- Do not edit already-applied migrations in `server/prisma/migrations/` or generated output in `server/prisma/generated/` and `client/dist/`.
- Never touch real/production databases, secrets, or deploy configurations without explicit approval.
- Stay within task/branch scope (no drive-by refactors).
