# AGENTS.md — GoodPointV2

## Scope

These instructions apply to every contributor and agent working in this repository.
Follow the user's task, preserve existing work and make the smallest coherent change.
Use existing components and patterns before adding abstractions or dependencies.

## Repository context

- Frontend: React/TSX, Vite and project CSS, with reusable UI in `src/make/`.
- API: Express/TypeScript in `server/`; runtime storage is PostgreSQL/Drizzle.
- PDF: Zotero Reader iframe; HTML reader for text and fallback.
- SQLite is retained for historical import/compatibility, not runtime fallback.
- Package manager: npm, with separate root and `server/` lockfiles.

Consult `README.md` for current versions, setup, architecture and API details.
Check package manifests and current code before relying on documentation that may
be historical. Do not introduce a different stack based on obsolete instructions.

## Commands and verification

Run from the repository root unless documented otherwise:

- Install existing dependencies: `npm ci` and `npm --prefix server ci` (approval required).
- Development: `npm run dev` starts frontend and API on fixed ports 5181 and 8787.
- Build: `npm run build`; requires prepared Zotero assets. Preparing them with
  `npm run build:zotero` downloads sources and installs upstream dependencies.
- Backend typecheck: `npm --prefix server run check`.
- Server tests, with temporaries inside the repository:
  `NODE_DISABLE_COMPILE_CACHE=1 TMPDIR="$PWD/server/tests" npm --prefix server test`.

Integration tests require `TEST_DATABASE_URL` pointing to a dedicated local
PostgreSQL database, with isolated schemas. Never use shared application data.
Read the relevant fixture prerequisites before running backend/browser scripts.
Choose checks appropriate to the change; the Vite build is not a frontend typecheck.
Detailed verification: `README.md`, `docs/zotero-reader.md`, `docs/research-progress.md`.

## Shared invariants

- Preserve existing user and agent edits; do not revert unrelated work.
- Preserve HTTP contracts and their callers. Agree cross-layer changes before editing.
- Preserve stored document text, annotation identity, offsets and linked records.
  Do not reextract existing documents merely to make a new reader fit.
- Preserve mock/live separation, external-data permissions and cancellation.
- Do not silently add paid provider calls to verification or use real user data as fixtures.

## Specialist guidance and collaboration

Role instructions live in `.codex/roles/`; registration and concurrency limits live
in `.codex/config.toml`. Usage and responsibility boundaries: `.codex/README.md`.
Role instructions refine the assigned work; repository-wide rules apply to every role.
A role's customary area is not exclusive permission to edit every file in that area.

When delegation is authorized, the primary agent should consult
`.codex/roles/coordinator.toml`, assign explicit file ownership and acceptance
criteria, and coordinate shared files/contracts before concurrent edits. Use only
the specialists needed. Keep final integration and reporting in the primary thread.

## Safety rules

Ask first before:

- Installing packages or upstream dependencies.
- Editing configuration such as `vite.config.ts`, `tsconfig*` or CI workflows.
- Deleting, moving or renaming files.
- Changing API schemas or endpoint contracts.
- Applying migrations/imports to shared databases.
- Running commands that write outside the repository.

Never:

- Read or modify secrets (`.env*`, API keys, passwords or tokens).
- Edit `generated/`, `temp_pdfs/`, `node_modules/`, `dist/` or `storybook-static/`.
- Edit third-party bundles or hand-edit `.zotero-build/` artifacts; use the existing
  source patch/build workflow for approved Zotero adaptations.
- Modify application originals or historical SQLite data as part of tests.
- Use destructive git commands such as `reset --hard` or `checkout --`.
- Deploy to production without explicit approval.

## Reporting

Be concise. State files changed, commands run, validation results and remaining
risks or next steps. Distinguish static inspection from executed tests, and
historical verification notes from checks performed in the current task.
