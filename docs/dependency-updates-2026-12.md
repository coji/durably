# Dependency updates — December 2026

## Runtime and actions

Node.js 24.23.0 is the latest Node 24 release on npm as of December 9. pnpm is updated from 12.18.0 to 12.28.0. The managed runtime, engine requirement, and the Shannon audit Docker image (base image and global pnpm) now match. A new audit-workflow test fails when the Dockerfile's Node.js or pnpm version differs from `devEngines.runtime` or `packageManager`; the pnpm line had been missed in the first pass of this update. GitHub Actions keep full commit pins; pnpm/setup moves from 3.1.2 to 3.2.0.

## Dependencies and compatibility

Workspace direct dependencies use their latest minor and patch releases, except vite 8.4.2: it was published about 19 hours before this update, and pnpm's default `minimumReleaseAge` (1 day) blocks it. The constraints recorded in [the November notes](dependency-updates-2026-11.md) still apply:

- Node.js and @types/node stay on 24 (types 24.19.4).
- The Vercel example stays on React Router 7 because `@vercel/react-router` 1.3.7 requires major 7. It moves from 7.18.5 to 7.18.7, which includes the 7.18.6 fix for GHSA-mp5r-736v-j8x9 (denial of service in `@react-router/node` and `@react-router/serve` request handling). That advisory is not in the global advisory database, so `pnpm audit` did not report it. Other Router examples use 8.5.3.
- The website keeps React 18.3.1 for VitePress's DocSearch renderer.

Notable updates: Vitest 5.1.2, Vite 8.4.1 (fixes GHSA-p4f5-76q4-ffq7, which affected Vite 8.3.6 and earlier), oxlint 1.97.0, oxfmt 0.82.0, turbo 2.11.14, lefthook 2.3.2, better-sqlite3 13.2.0, Testcontainers 12.2.2, and Satori 0.64.3. better-sqlite3 is a runtime dependency of `@coji/durably`: 13.2.0 bundles SQLite 3.54.1 (was 3.53.4) and prefers a locally compiled binary over a prebuilt one; the changelog records this. Satori 0.64.3 pins fflate 0.7.5 itself, so the `satori>fflate` override is removed; `@shuding/opentype.js>fflate` stays as a minimum-version guard, since that package allows `^0.7.3`. Regenerating the OG image with Satori 0.64.3 gives the same layout, so the committed image is unchanged.

## Validation and remaining advisories

- pnpm build and pnpm validate pass, including PostgreSQL containers and Chromium tests: 1,407 package tests pass, 8 existing tests are skipped, and 20 audit-workflow tests pass (including the new audit-image version test).
- No public API or architecture changes; ADR-0002 continues to apply.

pnpm audit reports **0 critical, 1 high, 11 moderate, 1 low**. All findings are in the same chains as November: VitePress's Vite 5/esbuild development server, Testcontainers' archiver chain (glob), and React Doctor's ESLint chain (minimatch). Their fixes require incompatible major upgrades. VitePress's Vite 5 is also in the range of GHSA-p4f5-76q4-ffq7, a critical advisory that is not in the global advisory database and so is not counted above. It is exploitable only when the development server is exposed to the network (`--host` or `server.host`); the website's `dev` script does not do that, so do not run `vitepress dev --host` until VitePress moves to a fixed Vite.
