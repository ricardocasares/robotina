import {
  Console,
  Duration,
  Effect,
  Layer,
  Option,
  Queue,
  Result,
  Stream,
} from 'effect'
import { FetchHttpClient } from 'effect/http'
import qrcode from 'qrcode-terminal'

/**
 * A small terminal client for `@robotina/whatsapp`: link this device to a
 * WhatsApp account (QR code, or a pairing code with `--phone`), keep the
 * session in a SQLite file, print what happens, and take a few commands from
 * stdin.
 *
 *   bun run start [--phone <number>] [--db <path>]
 *
 * Commands once connected:
 *
 *   send <jid> <text…>     send a text message
 *   archive <jid>          archive a chat on every device
 *   unarchive <jid>
 *   mute <jid>             mute a chat for 8 hours
 *   unmute <jid>
 *   sync                   fetch the app state again
 *   resync                 fetch it from scratch and announce every record
 *   history <jid> [id]     ask the phone for the 50 messages before one
 *   logout                 unlink this device
 *   quit                   exit, keeping the session
 *
 * The connection is rebuilt whenever WhatsApp closes it, which it does right
 * after a successful pairing (stream error 515), until the device is logged
 * out or `quit` is typed.
 */
import { BunCrypto, BunRuntime, BunSocket } from '@effect/platform-bun'
import { SqliteClient } from '@effect/sql-sqlite-bun'
import {
  AppState,
  AuthStore,
  DisconnectReason,
  MessageStore,
  Proto,
  WebVersion,
  WhatsAppClient,
  isLoggedOutCode,
} from '@robotina/whatsapp'
import type { StoredMessage, WhatsAppEvent } from '@robotina/whatsapp'

// ---------------------------------------------------------------------------
// Arguments

interface Args {
  readonly phone: string | undefined
  readonly db: string
}

const parseArgs = (argv: ReadonlyArray<string>): Args => {
  let phone: string | undefined
  let db = `${import.meta.dir}/../data/whatsapp.sqlite`
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = argv[i + 1]
    if (arg === '--phone' && value !== undefined) {
      phone = value
      i++
    } else if (arg === '--db' && value !== undefined) {
      db = value
      i++
    }
  }
  return { phone, db }
}

const args = parseArgs(process.argv.slice(2))

// ---------------------------------------------------------------------------
// Printing

const textOf = (stored: StoredMessage): string => {
  if (stored.message === undefined) {
    return stored.stubType === undefined
      ? '(empty)'
      : `(stub ${stored.stubType})`
  }
  const decoded = Proto.Message.decode(stored.message)
  if (Result.isFailure(decoded)) return '(undecodable)'
  const message = decoded.success
  const text =
    message.conversation ??
    message.extendedTextMessage?.text ??
    message.imageMessage?.caption ??
    message.videoMessage?.caption
  if (text !== undefined) return text
  const kind = Object.keys(message)[0]
  return kind === undefined ? '(empty)' : `(${kind})`
}

const describeAction = (action: AppState.Action): string => {
  switch (action._tag) {
    case 'Archive':
      return `${action.archived ? 'archived' : 'unarchived'} ${action.jid}`
    case 'Pin':
      return `${action.pinned ? 'pinned' : 'unpinned'} ${action.jid}`
    case 'Mute':
      return action.muted
        ? `muted ${action.jid}${Option.isSome(action.until) ? ` until ${new Date(action.until.value).toISOString()}` : ''}`
        : `unmuted ${action.jid}`
    case 'MarkRead':
      return `${action.read ? 'read' : 'unread'} ${action.jid}`
    case 'Star':
      return `${action.starred ? 'starred' : 'unstarred'} ${action.key.id} in ${action.key.remoteJid}`
    case 'DeleteMessage':
      return `deleted ${action.key.id} in ${action.key.remoteJid}`
    case 'ClearChat':
      return `cleared ${action.jid}`
    case 'DeleteChat':
      return `deleted chat ${action.jid}`
    case 'Lock':
      return `${action.locked ? 'locked' : 'unlocked'} ${action.jid}`
    case 'Contact':
      return `contact ${action.jid} is "${action.name ?? action.firstName ?? '?'}"${action.lid !== undefined ? ` (${action.lid})` : ''}`
    case 'PushName':
      return `push name is "${action.name}"`
    case 'LidMapping':
      return `${action.lid} is ${action.pn}`
    case 'Setting':
      return `setting ${action.setting} = ${String(action.value)}`
    case 'Label':
      return `label ${action.id} "${action.name ?? ''}"${action.deleted ? ' (deleted)' : ''}`
    case 'LabelAssociation':
      return `label ${action.labelId} ${action.labeled ? 'on' : 'off'} ${action.jid}${action.messageId !== undefined ? `/${action.messageId}` : ''}`
    case 'Unknown':
      return 'unknown action'
  }
}

/** A change in one line; an unknown one shows its index and value fields. */
const describeChange = (change: AppState.Change): string => {
  if (change.action._tag !== 'Unknown') return describeAction(change.action)
  const fields = Object.keys(change.mutation.value).filter(
    key => key !== 'timestamp',
  )
  return `unknown ${change.mutation.operation} ${change.mutation.index.join(' ')}${fields.length === 0 ? '' : ` {${fields.join(', ')}}`}`
}

const printEvent = (event: WhatsAppEvent): Effect.Effect<void> => {
  switch (event._tag) {
    case 'ConnectionUpdate':
      return event.state._tag === 'Closed'
        ? Console.log(
            `connection closed: ${event.state.code} ${event.state.reason}`,
          )
        : Console.log(`connection: ${event.state._tag}`)
    case 'QrCode':
      return args.phone === undefined
        ? Effect.sync(() => {
            console.log('scan this with WhatsApp > Linked devices:')
            qrcode.generate(event.qr, { small: true })
          })
        : Effect.void
    case 'PairingSuccess':
      return Console.log(
        `paired as ${event.me.id}${event.me.name === undefined ? '' : ` (${event.me.name})`}; WhatsApp will restart the connection now`,
      )
    case 'MessagesUpsert':
      return Effect.forEach(
        event.messages,
        message =>
          Console.log(
            `[${event.type}] ${new Date(message.timestamp * 1000).toISOString()} ${message.key.fromMe ? 'me' : (message.pushName ?? message.key.participant ?? message.key.remoteJid)} in ${message.key.remoteJid}: ${textOf(message)}`,
          ),
        { discard: true },
      )
    case 'MessageStatusUpdate':
      return Console.log(`message ${event.key.id}: status ${event.status}`)
    case 'MessageReceipt':
      return Console.log(
        `message ${event.key.id}: ${event.receiptType} receipt${event.participant === undefined ? '' : ` from ${event.participant}`}`,
      )
    case 'HistorySync':
      return Console.log(
        `history chunk ${event.chunk.chunkOrder ?? '?'} (${event.chunk.progress ?? '?'}%): ${event.chunk.chats.length} chats, ${event.chunk.messages.length} messages, ${event.chunk.contacts.length} contacts${event.isLatest ? ' (first after linking)' : ''}${event.peerDataRequestSessionId === undefined ? '' : ` (on demand, session ${event.peerDataRequestSessionId})`}`,
      )
    case 'AppStateSync':
      return Console.log(
        `app state ${event.collection} v${event.version}:\n${event.changes
          .map(change => `  ${describeChange(change)}`)
          .join('\n')}`,
      )
    case 'MediaReupload':
      return Console.log(
        `media re-upload for ${event.key.id}: ${Result.isSuccess(event.result) ? 'ok' : event.result.failure.message}`,
      )
    case 'PeerDataResponse':
      return Console.log(
        `peer data response to ${event.response.stanzaId ?? '?'} (type ${event.response.peerDataOperationRequestType ?? '?'}, ${event.response.peerDataOperationResult?.length ?? 0} results): ${event.messages.length} messages`,
      )
    case 'CredsUpdate':
      return Effect.void
    case 'UnhandledNode':
      return Console.log(
        `<${event.node.tag}${event.node.attrs.type === undefined ? '' : ` type=${event.node.attrs.type}`}> from ${event.node.attrs.from ?? '?'}`,
      )
  }
}

// ---------------------------------------------------------------------------
// Commands

const MUTE_FOR = Duration.hours(8)

/** How many messages `history` asks the phone for, as the web app's thread does. */
const HISTORY_PAGE = 50

const RECONNECT_DELAY = Duration.seconds(3)

/** Runs one command line; `true` means quit. */
const runCommand = (
  client: WhatsAppClient['Service'],
  auth: AuthStore['Service'],
  messages: MessageStore['Service'],
  line: string,
): Effect.Effect<boolean> => {
  const [command, jid, ...rest] = line.trim().split(/\s+/)
  const needsJid = (
    run: (jid: string) => Effect.Effect<unknown, { readonly message: string }>,
  ) =>
    jid === undefined || jid === ''
      ? Console.log(`usage: ${command} <jid> …`)
      : run(jid).pipe(
          Effect.asVoid,
          Effect.catch(error => Console.log(`failed: ${error.message}`)),
        )
  switch (command) {
    case 'send':
      return needsJid(to =>
        client
          .sendText(to, rest.join(' '))
          .pipe(Effect.tap(sent => Console.log(`sent ${sent.key.id}`))),
      ).pipe(Effect.as(false))
    case 'archive':
    case 'unarchive':
      return needsJid(to =>
        client.modifyChat(
          to,
          AppState.ChatModification.Archive({
            archived: command === 'archive',
            lastMessages: [],
          }),
        ),
      ).pipe(Effect.as(false))
    case 'mute':
    case 'unmute':
      return needsJid(to =>
        Effect.flatMap(
          Effect.clockWith(clock => clock.currentTimeMillis),
          now =>
            client.modifyChat(
              to,
              AppState.ChatModification.Mute({
                muted: command === 'mute',
                until:
                  command === 'mute'
                    ? Option.some(now + Duration.toMillis(MUTE_FOR))
                    : Option.none(),
              }),
            ),
        ),
      ).pipe(Effect.as(false))
    case 'sync':
      return client.syncAppState().pipe(
        Effect.catch(error => Console.log(`failed: ${error.message}`)),
        Effect.as(false),
      )
    case 'resync':
      // Forget the stored versions, so the next sync starts from snapshots
      // and announces every record again.
      return auth
        .setKeys({
          'app-state-sync-version': Object.fromEntries(
            AppState.COLLECTIONS.map(name => [name, null]),
          ),
        })
        .pipe(
          Effect.andThen(client.syncAppState()),
          Effect.catch(error => Console.log(`failed: ${error.message}`)),
          Effect.as(false),
        )
    case 'history':
      // The store lists newest first: without an id the anchor is the oldest.
      return needsJid(chat =>
        messages.list(chat).pipe(
          Effect.map(found =>
            Option.fromNullishOr(
              rest[0] === undefined
                ? found.at(-1)
                : found.find(message => message.key.id === rest[0]),
            ),
          ),
          Effect.flatMap(
            Option.match({
              onNone: () =>
                Console.log(`no stored message of ${chat} to count back from`),
              onSome: anchor =>
                client
                  .requestHistory({
                    chatJid: anchor.key.remoteJid,
                    oldestMessage: anchor,
                    count: HISTORY_PAGE,
                  })
                  .pipe(
                    Effect.tap(id =>
                      Console.log(
                        `asked for ${HISTORY_PAGE} messages before ${anchor.key.id} (${new Date(anchor.timestamp * 1000).toISOString()}) with ${id}`,
                      ),
                    ),
                  ),
            }),
          ),
        ),
      ).pipe(Effect.as(false))
    case 'logout':
      return client.logout.pipe(
        Effect.catch(error => Console.log(`failed: ${error.message}`)),
        Effect.as(false),
      )
    case 'quit':
    case 'exit':
      return Effect.succeed(true)
    case '':
    case undefined:
      return Effect.succeed(false)
    default:
      return Console.log(
        'commands: send <jid> <text>, archive|unarchive <jid>, mute|unmute <jid>, sync, resync, history <jid> [id], logout, quit',
      ).pipe(Effect.as(false))
  }
}

/** Lines typed on stdin, for as long as the process lives. */
const stdinLines = Effect.fnUntraced(function* (lines: Queue.Queue<string>) {
  yield* Effect.promise(async () => {
    for await (const line of console) {
      await Effect.runPromise(Queue.offer(lines, line))
    }
  })
})

// ---------------------------------------------------------------------------
// One connection

/** Asks for a pairing code once the server is handing out QR refs. */
const pairWithCode = (
  client: WhatsAppClient['Service'],
  phone: string,
): Effect.Effect<void> =>
  client.requestPairingCode(phone).pipe(
    Effect.flatMap(code =>
      Console.log(
        `enter this code on the phone (WhatsApp > Linked devices > Link with phone number): ${code}`,
      ),
    ),
    Effect.catch(error => Console.log(`pairing code failed: ${error.message}`)),
  )

const session = Effect.fnUntraced(function* (lines: Queue.Queue<string>) {
  const client = yield* WhatsAppClient
  const auth = yield* AuthStore
  const messages = yield* MessageStore
  const me = yield* client.me
  yield* Console.log(
    Option.isSome(me)
      ? `connecting as ${me.value.id}…`
      : `not linked yet; connecting to pair${args.phone === undefined ? ' with a QR code' : ` with a code for ${args.phone}`}…`,
  )

  // With `--phone`, the first QR (the server is ready to pair) triggers one
  // request for a pairing code.
  let codeRequested = false
  yield* client.events.pipe(
    Stream.runForEach(event =>
      printEvent(event).pipe(
        Effect.andThen(() => {
          if (
            event._tag !== 'QrCode' ||
            args.phone === undefined ||
            codeRequested
          ) {
            return Effect.void
          }
          codeRequested = true
          return pairWithCode(client, args.phone)
        }),
      ),
    ),
    Effect.forkScoped,
  )

  const commands = Queue.take(lines).pipe(
    Effect.flatMap(line => runCommand(client, auth, messages, line)),
    Effect.repeat({ until: quit => quit }),
    Effect.map(() => 'quit' as const),
  )
  const closed = client.closed.pipe(Effect.map(() => 'closed' as const))
  const outcome = yield* Effect.raceFirst(commands, closed)
  if (outcome === 'quit') return Option.none()
  return Option.some(yield* client.closed)
})

const live = (db: string) =>
  WhatsAppClient.layerWebSocket.pipe(
    // The stores stay visible for `resync` and `history`.
    Layer.provideMerge(AuthStore.layerSql),
    Layer.provideMerge(MessageStore.layerSql),
    Layer.provide(SqliteClient.layer({ filename: db })),
    Layer.provide(BunSocket.layerWebSocketConstructor),
    // Advertises the WhatsApp Web version the site serves today.
    Layer.provide(WebVersion.layer),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(BunCrypto.layer),
  )

// ---------------------------------------------------------------------------
// Main

const main = Effect.gen(function* () {
  yield* Console.log(`session database: ${args.db}`)
  const lines = yield* Queue.unbounded<string>()
  yield* stdinLines(lines).pipe(Effect.forkScoped)
  while (true) {
    const ended = yield* session(lines).pipe(
      Effect.provide(live(args.db)),
      Effect.scoped,
    )
    if (Option.isNone(ended)) return yield* Console.log('bye')
    if (isLoggedOutCode(ended.value.code)) {
      return yield* Console.log(
        `logged out (${ended.value.code} ${ended.value.reason}); delete ${args.db} to pair again`,
      )
    }
    if (ended.value.code === DisconnectReason.ConnectionReplaced) {
      // Another process opened this session; fighting it would only make
      // both reconnect in a loop.
      return yield* Console.log(
        'another connection took over this session (440 conflict); stop it and run again',
      )
    }
    // Right after pairing the restart is immediate; anything else gets a
    // moment, so a flapping server is not hammered.
    if (ended.value.code !== DisconnectReason.RestartRequired) {
      yield* Effect.sleep(RECONNECT_DELAY)
    }
    yield* Console.log('reconnecting…')
  }
})

main.pipe(
  Effect.scoped,
  Effect.tapError(error => Console.error(`fatal: ${error.message}`)),
  BunRuntime.runMain,
)
