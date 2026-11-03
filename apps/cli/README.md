# @robotina/cli

A small terminal client over [`@robotina/whatsapp`](../../packages/whatsapp):
link a device to a WhatsApp account, keep the session in a SQLite file, print
what happens on the account, and send a few commands. It exists to run the
package against WhatsApp's real gateway, which the package's own tests never
touch.

## Running

From the repository root, after `bun install`:

```bash
bun run --cwd apps/cli start
```

The first run shows a QR code to scan with WhatsApp > Linked devices. To link
with a pairing code instead (the 8 characters you type on the phone under
Linked devices > Link with phone number), pass the account's number:

```bash
bun run --cwd apps/cli start --phone 5491112345678
```

WhatsApp closes the connection right after a successful pairing; the client
reconnects by itself and logs in. From then on every run logs in with the
stored session until the device is unlinked (`logout`, or from the phone).

| Flag               | Meaning                                                       |
| ------------------ | ------------------------------------------------------------- |
| `--phone <number>` | Link with a pairing code for that number instead of a QR code |
| `--db <path>`      | The session database; default `apps/cli/data/whatsapp.sqlite` |

The default database lives in `apps/cli/data/`, which git ignores. Delete
the file to pair again from scratch.

## What it prints

Connection state changes, pairing, every message received or sent (with its
text when it has one), receipts and status updates, history chunks from the
phone, app-state changes in plain words (`archived <jid>`, `muted <jid> until
…`, `contact <jid> is "…"`, `push name is "…"`, `setting … = …`), and the
stanzas nothing interprets yet (`<notification type=…>`). An app-state record
this client does not interpret is printed with its index, for example
`unknown set out_contact <jid>`.

## Commands

Type them on stdin once connected:

| Command              | Effect                                                      |
| -------------------- | ----------------------------------------------------------- |
| `send <jid> <text…>` | Send a text message                                         |
| `archive <jid>`      | Archive the chat on every device of the account             |
| `unarchive <jid>`    |                                                             |
| `mute <jid>`         | Mute the chat for 8 hours                                   |
| `unmute <jid>`       |                                                             |
| `sync`               | Fetch what changed in the app state                         |
| `resync`             | Forget the stored app-state versions and fetch it all again |
| `history <jid> [id]` | Ask the phone for the 50 messages before a stored one       |
| `logout`             | Unlink this device                                          |
| `quit`               | Exit, keeping the session                                   |

`history` counts back from the oldest message the session database holds
for the chat, or from the one with that id; the answer arrives as a peer
data response and an on-demand history chunk.

A JID is `<number>@s.whatsapp.net` for a person, `<id>@lid` for a chat the
account knows by its LID, `<id>@g.us` for a group.

## One session, one process

WhatsApp allows one connection per linked device. A second process on the
same database takes the connection over and the first one is closed with
`440 conflict`; the client then stops rather than fight back. Run one copy
at a time, or link a second device with another `--db`.
