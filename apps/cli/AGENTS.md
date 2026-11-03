# Agent Development Notes

`@robotina/cli` is a Bun terminal client over `@robotina/whatsapp`. It is a
development tool, not a product: its job is to run the package against
WhatsApp's real gateway and show what comes back. Read
[`README.md`](./README.md) for what it does and
[`../../packages/whatsapp/AGENTS.md`](../../packages/whatsapp/AGENTS.md) for
the package it drives; the client's own conventions are the package's.

## Commands

Run from this directory or scope from the root with `--filter=@robotina/cli`.

- `bun run start [--phone <number>] [--db <path>]`: the client.
- `bun run typecheck`: `tsc --noEmit`.
- `bun run lint`: oxlint, then the Effect type-aware rules (`effect-tsgo`).
  Warnings fail the build.
- `bun run format` (root): oxfmt. Run it before committing.

There are no tests: everything the client does is the package's, which is
tested there. Verify a change by running the client against a linked account.

## Shape

One file, `src/main.ts`:

- `live(db)` wires `WhatsAppClient.layerWebSocket` with the SQL stores over
  `@effect/sql-sqlite-bun`, `BunSocket`, `FetchHttpClient` and `BunCrypto`, and
  `WebVersion.layer` so it advertises the WhatsApp Web version the site serves
  today (the library's default when the site cannot be reached).
  The `AuthStore` and `MessageStore` are merged into the layer's output,
  because `resync` writes to the one and `history` reads the other.
- `session` runs one connection: it prints the client's events, handles the
  pairing-code request, and runs stdin commands until the connection closes
  or `quit` is typed.
- `main` rebuilds the layer and runs `session` again after each disconnect,
  at once after the post-pairing restart (515), after a pause otherwise, and
  stops when the device is logged out or another process took the session
  over (440).

## Rules of the road

- The session database defaults to `data/whatsapp.sqlite` here, ignored by
  git. Never commit one, and never point two running copies at the same
  file: the second takes the connection over (`440 conflict`).
- The client talks to a real account. Commands that change state (`send`,
  `archive`, `mute`, `logout`) do what they say on the user's WhatsApp; run
  them only when asked to.
- Reading stdin uses Bun's `console` async iterator; keep the command loop
  outside the connection so typed lines survive a reconnect.
- Printing is the only place that interprets app-state actions here; a new
  `AppState.Action` variant in the package needs a line in `describeAction`,
  which the exhaustive `switch` enforces.

## Commit scope

Commits touching this app use the `cli` scope (`cli: add a mute command`).
