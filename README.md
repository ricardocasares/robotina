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

## Getting Started

```bash
bun install
bun dev
```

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

## Learn More

- [Foldkit Documentation](https://foldkit.dev)
- [Effect Documentation](https://effect.website)
- [Turborepo Documentation](https://turborepo.com/docs)
