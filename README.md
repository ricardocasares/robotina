# robotina

A Bun + Turborepo monorepo.

| Workspace                  | Description                                                      |
| -------------------------- | ---------------------------------------------------------------- |
| `apps/web`                 | Foldkit application built with Effect                            |
| `apps/design`              | Design-system site: showcase, component pages, blocks            |
| `packages/ui`              | Design system: Foldkit UI in the shadcn Mira style               |
| `packages/tsconfig`        | Shared TypeScript config                                         |
| `packages/whatsapp`        | Effect WhatsApp Web client (browser, Node, Bun)                  |
| `packages/ai-transformers` | Effect AI provider for in-browser LLMs (Transformers.js, WebGPU) |
| `packages/benchmarks`      | Language and decision model benchmarks on WebGPU                 |
| `benchmarks/*`             | One model to benchmark per workspace, with its stored results    |

## Getting Started

```bash
bun install
portless proxy start --lan   # once per boot; binds 443, asks for sudo
bun dev
```

`bun dev` is the only way to start the dev servers. It serves each one on
its own `.local` name through
[portless](https://github.com/vercel-labs/portless) on the LAN:

| Workspace                            | URL                           |
| ------------------------------------ | ----------------------------- |
| `apps/web`                           | https://robotina.local        |
| `apps/design`                        | https://design.local          |
| `packages/ai-transformers` (harness) | https://ai-transformers.local |

In a git worktree, `bun dev` puts the last segment of the branch name in
front of each one (branch `fix/chat-marker` serves
`https://chat-marker.robotina.local`), so it runs alongside the main
checkout's servers. `portless get robotina` prints the
URL for the checkout you are in.

## Tasks

Run from the root; Turborepo fans them out to every workspace:

```bash
bun run build
bun run test
bun run typecheck
bun run lint
bun run format
```

Target a single workspace with `bunx turbo run <task> --filter=@robotina/web`.

## GitHub Pages

After checks pass on `main`, [CI](.github/workflows/ci.yml) publishes
[`apps/web`](apps/web) to [GitHub Pages](https://ricardocasares.github.io/robotina/).
To redeploy, run **CI** from the **Actions** tab and select `main`.
Pull requests only run checks.

The workflow reads the site's base path from Pages and passes it to Vite
for both assets and routes. It copies `index.html` to `404.html` so opening
a nested link directly loads the app. Pages returns HTTP 404 for that
initial request.

## Learn More

- [Foldkit Documentation](https://foldkit.dev)
- [Effect Documentation](https://effect.website)
- [Turborepo Documentation](https://turborepo.com/docs)
