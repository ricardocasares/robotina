# Agent Development Notes

This is a Bun workspaces monorepo orchestrated by Turborepo.

- `apps/web`: the Foldkit app. Read [`apps/web/AGENTS.md`](./apps/web/AGENTS.md) and [`apps/web/FOLDKIT.md`](./apps/web/FOLDKIT.md) before touching it.
- `packages/tsconfig`: shared TypeScript config (`@whatsabi/tsconfig/base.json`), extended by each workspace's `tsconfig.json`.

## Conventions

- Install from the root with `bun install`. Bun uses the isolated linker, so each workspace gets its own `node_modules` and must declare every dependency it uses.
- Run tasks from the root through Turborepo: `bun run dev|build|test|typecheck|lint`. Scope to one workspace with `bunx turbo run <task> --filter=@whatsabi/web`.
- Add a dependency to a workspace with `bun add <pkg> --cwd apps/web`. Reference workspace packages with `"workspace:*"`.
- Formatting (`oxfmt`) is configured and run once at the root; linting (`oxlint`) is per workspace.
- New workspaces go in `apps/*` (deployables) or `packages/*` (shared code), and get a task entry in `turbo.json` only if they need one beyond the shared defaults.
