# Agent Development Notes

This is a Foldkit app. Read [`FOLDKIT.md`](./FOLDKIT.md) before writing any code in this project. It covers the architecture, the APIs, and the conventions the project is built on.

Foldkit owns `FOLDKIT.md` and replaces it whole on upgrade. This file is yours. Anything you want an agent to know about this project goes below, where an upgrade won't touch it.

`FOLDKIT.md` reads the line below to decide whether it has already offered to vendor the Foldkit source. Leave it in place.

subtree_prompted: true

## Project Notes

This app lives at `apps/web` in a Bun + Turborepo monorepo (see the root `AGENTS.md`). Paths in `FOLDKIT.md` (`./node_modules/...`, `src/`) are relative to this directory, except the Foldkit subtree.

The Foldkit subtree is vendored at the repo root in `.repos/foldkit`, not in `./repos/foldkit`. Wherever `FOLDKIT.md` says `repos/foldkit`, read `.repos/foldkit` at the root. The Effect v4 source is vendored next to it in `.repos/effect`. Both are read-only references that must never be imported. Read [`.repos/AGENTS.md`](../../.repos/AGENTS.md) for the rules and the re-pinning commands, which replace the `git subtree` commands in `FOLDKIT.md`.
