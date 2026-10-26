# Agent Development Notes

This is a Foldkit app. Read [`FOLDKIT.md`](./FOLDKIT.md) before writing any code in this project. It covers the architecture, the APIs, and the conventions the project is built on.

Foldkit owns `FOLDKIT.md` and replaces it whole on upgrade. This file is yours. Anything you want an agent to know about this project goes below, where an upgrade won't touch it.

`FOLDKIT.md` reads the line below to decide whether it has already offered to vendor the Foldkit source. Leave it in place.

subtree_prompted: false

## Project Notes

This app lives at `apps/web` in a Bun + Turborepo monorepo (see the root `AGENTS.md`). Paths in `FOLDKIT.md` (`./repos/foldkit`, `./node_modules/...`, `src/`) are relative to this directory. `git subtree` must run from the repo root, so use `--prefix=apps/web/repos/foldkit` and read the version from `apps/web/node_modules/foldkit/package.json`.
