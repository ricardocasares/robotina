# Agent Development Notes

This is a Bun workspaces monorepo orchestrated by Turborepo.

- `apps/web`: the Robotina app (Foldkit), with its settings area and the in-browser model engine. Read [`apps/web/AGENTS.md`](./apps/web/AGENTS.md), [`apps/web/FOLDKIT.md`](./apps/web/FOLDKIT.md) and [`apps/web/DESIGN.md`](./apps/web/DESIGN.md) before touching it.
- `packages/tsconfig`: shared TypeScript config (`@robotina/tsconfig/base.json`), extended by each workspace's `tsconfig.json`.
- `packages/whatsapp`: the Effect WhatsApp client library. Read [`packages/whatsapp/AGENTS.md`](./packages/whatsapp/AGENTS.md) and [`packages/whatsapp/DESIGN.md`](./packages/whatsapp/DESIGN.md) before touching it.
- `packages/ai-transformers`: the Effect AI provider for in-browser models (Transformers.js). Read [`packages/ai-transformers/AGENTS.md`](./packages/ai-transformers/AGENTS.md) and [`packages/ai-transformers/DESIGN.md`](./packages/ai-transformers/DESIGN.md) before touching it.
- `packages/ui`: the design system, Foldkit UI components styled as Tailwind class strings in the shadcn Mira style. Read [`packages/ui/AGENTS.md`](./packages/ui/AGENTS.md) before touching it.
- `apps/design`: the design-system site (showcase, component pages, blocks), a Foldkit app over `packages/ui`. Read [`apps/design/AGENTS.md`](./apps/design/AGENTS.md) before touching it.
- `apps/cli`: a small Bun terminal client over `packages/whatsapp` (link a device by QR or pairing code, print events, send a few commands), with its session in a SQLite file under `apps/cli/data/` (ignored by git). Read [`apps/cli/AGENTS.md`](./apps/cli/AGENTS.md) before touching it.
- `packages/benchmarks` and `benchmarks/*`: language and decision model benchmarks on WebGPU, one workspace per model so Turborepo caches each on its own. `bun run bench:report` reads the results without running anything. Read [`packages/benchmarks/AGENTS.md`](./packages/benchmarks/AGENTS.md) before adding a model or touching them.
- `.repos`: vendored upstream sources (Foldkit, Effect v4, Baileys, Transformers.js, browser-ai) as git subtrees. They're read-only references and must never be imported. Read [`.repos/AGENTS.md`](./.repos/AGENTS.md) before using them.

## Conventions

- Install from the root with `bun install`. Bun uses the isolated linker, so each workspace gets its own `node_modules` and must declare every dependency it uses.
- Run tasks from the root through Turborepo: `bun run build|test|typecheck|lint`. Scope to one workspace with `bunx turbo run <task> --filter=@robotina/web`.
- Start the dev servers with `bun dev` from the root and nothing else: never run a workspace's `dev` or `vite` directly, and don't add a `.claude/launch.json` (open the URLs below in a browser instead). Everything served on a URL gets its own `.local` name through portless in LAN mode: each workspace's `dev` script is `portless run vite`, which takes the name from the `"portless"` key in its `package.json`, so `apps/web` is at `https://robotina.local`, `apps/design` at `https://design.local` and the `packages/ai-transformers` harness at `https://ai-transformers.local`. In a git worktree `portless run` puts the branch's last segment in front (`https://<branch>.robotina.local`), so a worktree's `bun dev` runs alongside the main checkout's; `portless get robotina` prints the URL for the checkout you are in, and that is the one to test against. Never pass the name on the command line (`portless <name> vite`): that form skips the worktree prefix and collides with the main checkout. A new dev server follows the same pattern (a `"portless"` name in its `package.json`, an entry in the root `portless.json`, its host in Vite's `server.allowedHosts`). The proxy must be running (`portless proxy start --lan`, once per boot, asks for sudo).
- Add a dependency to a workspace with `bun add <pkg> --cwd apps/web`. Reference workspace packages with `"workspace:*"`.
- Formatting (`oxfmt`) is configured and run once at the root: `bun run format` writes, `bun run format:check` only checks. Both pass `--disable-nested-config`, because a `.repos` subtree that ships its own formatter config (`.repos/foldkit/.oxfmtrc.jsonc`) would otherwise escape `ignorePatterns` and get formatted. CI runs the check as the Turborepo root task `//#format:check`, whose `inputs` are the tracked files outside `.repos`; keep them in step with what `oxfmt` formats, or Turborepo will replay a stale result. Linting (`oxlint`) is per workspace.
- Each workspace's `lint` script patches oxlint for the Effect rules, and every workspace shares one patched copy under the root `node_modules`. Patching it from several tasks at once races (`PatcherError: Transaction source does not exist`) on a fresh install, which is the state CI starts in. So `lint` depends on the root `//#lint:patch` task, which patches once before the workspace lint tasks run in parallel; the per-workspace patch then finds it already applied. Keep that task `cache: false`, or a cache hit would skip the patch on a fresh install.
- New workspaces go in `apps/*` (deployables), `packages/*` (shared code) or `benchmarks/*` (one model to benchmark, added with `bun run bench:add`), and get a task entry in `turbo.json` only if they need one beyond the shared defaults.

## Branch Names

Name a branch after what it does: a kind, a slash, then a brief description in kebab case.

```
feat/one-tab-at-a-time
fix/on-demand-history
chore/bump-effect
```

- The kind is what the work is (`feat`, `fix`, `chore`, `docs`, `test`, `refactor`) or the area it is all about (`db`, `whatsapp`, `ui`, `ci`).
- Keep the description to a few words that say what changes, not how.
- Rename a generated branch (`claude/<adjective>-<name>-<hash>`, a worktree's default) with `git branch -m` before committing to it.

## Commit Messages

Use scoped commit messages:

```
<scope>: <description>

[optional body]

[optional trailer(s)]
```

The scope names the area the commit touches and always comes first. Pick it from the paths changed:

| Scope             | Covers                                                                                                    |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `web`             | `apps/web` (go narrower when it fits: `web/auth`, `web/chat`)                                             |
| `tsconfig`        | `packages/tsconfig`; new workspaces use their directory name the same way                                 |
| `whatsapp`        | `packages/whatsapp` (go narrower when it fits: `whatsapp/signal`, `whatsapp/noise`)                       |
| `ai-transformers` | `packages/ai-transformers` (go narrower when it fits: `ai-transformers/engine`, `ai-transformers/worker`) |
| `ui`              | `packages/ui` (go narrower when it fits: `ui/button`, `ui/theme`)                                         |
| `design`          | `apps/design` (go narrower when it fits: `design/showcase`, `design/blocks`)                              |
| `cli`             | `apps/cli`                                                                                                |
| `benchmarks`      | `packages/benchmarks` and `benchmarks/*` (go narrower when it fits: `benchmarks/kev-0.8b`)                |
| `repos/<name>`    | the `.repos/<name>` subtree and its pin (`repos/effect`); `repos` for `.repos` docs                       |
| `build`           | root tooling: `turbo.json`, root `package.json`, `bun.lock`, `.oxfmtrc.json`, CI (`.github/workflows`)    |
| `agents`          | agent instructions: `AGENTS.md` files outside `.repos`                                                    |
| `treewide`        | changes that cut across the whole tree                                                                    |

- A commit that spans areas uses the narrowest scope covering all of them, or lists two with a comma (`web, tsconfig: ...`). If neither fits, use `treewide`.
- Write the description in lowercase and the imperative mood (`add`, `fix`, `bump`), with no trailing period. Keep the subject line within 72 characters.
- The body explains why the change was made, not what changed; the diff already shows that. Wrap it at 72 columns.
- Put references in trailers (`Refs: #12`, `Co-authored-by: ...`), not in the subject.
- Mark breaking changes with a `BREAKING CHANGE:` trailer that describes the migration.
- Special commits keep Git's own message: the squash commits `git subtree` creates, which carry the `git-subtree-dir`/`git-subtree-split` lines re-pinning depends on, and reverts (`Revert "<original subject>"`).
- A `git subtree` merge commit gets a scoped message through `-m`: `repos/<name>: add <tag> as a subtree` for `git subtree add`, `repos/<name>: pin to <tag>` for `git subtree pull`.
- Don't generate changelogs from the commit log.

## Linear History

History on `main` is linear: never create merge commits, except the `git subtree` ones below.

- Update a branch with `git rebase main` (or `git pull --rebase`), never `git merge`.
- Land a branch on `main` by fast-forward (`git merge --ff-only`) or GitHub's "Rebase and merge". The repository only allows rebase merging; merge commits would hide the history, and squash merges would collapse the scoped commits into one.
- Before landing, rebase onto the current `main` and run `bun run typecheck`, `bun run test` and `bun run lint` on the result.
- The only merge commits allowed are the ones `git subtree add` and `git subtree pull` create for `.repos`, with a scoped message: re-pinning finds the last upstream through them (see [`.repos/AGENTS.md`](./.repos/AGENTS.md)). Never drop them or rebase across them.
