import { Clock, Context, Effect, Layer, Option, Ref } from 'effect'
import type { Scope } from 'effect'
import { SecureRandom } from 'effect/crypto'

import { AuthCreds } from '../AuthCreds'
import type { MessageKey } from '../AuthCreds'
import { AuthStore } from '../AuthStore'
import { child, children, node } from '../BinaryNode'
import type { BinaryNode } from '../BinaryNode'
import { Curve } from '../Crypto'
import * as Jid from '../Jid'
import {
  decodeMessage,
  encNode,
  encodeMessage,
  generateMessageId,
  senderKeyDistributionMessage,
  unwrapMessage,
} from '../Messages'
import { SignalRepository } from '../SignalRepository'
import type { PreKeyBundle } from '../SignalRepository'
import { encodeBigEndian } from '../internal/bytes'
import { Message } from '../proto/Message'
import type { FakeServer } from './FakeServer'

/**
 * A simulated remote WhatsApp user for tests: real Signal on its side, so a
 * client under test runs the whole protocol against it.
 *
 * ```ts
 * const server = yield* FakeServer.make()
 * const peer = yield* FakePeer.make({ jid: '15551230002@s.whatsapp.net' })
 * yield* peer.attach(server, { me: { id: '15551230001:7@s.whatsapp.net' } })
 *
 * // the client sends; the peer reads
 * const sent = yield* server.expect(stanza => stanza.tag === 'message')
 * const { message } = yield* peer.decryptIncoming(sent)
 *
 * // the peer writes; the client reads
 * yield* server.send(yield* peer.encryptFor({ jid: me, bundle }, message))
 * ```
 *
 * A peer whose `jid` is the client's own user acts as its phone: it answers
 * key queries for the account (so the client can encrypt peer messages for
 * it) and, sending with `attrs: { category: 'peer' }`, delivers what the phone
 * sends the companion (history sync notifications, peer data responses).
 * `attach` claims every device query that mentions the account, so a test
 * that talks to the phone and to another peer on one server should not rely
 * on the other peer's device lists.
 *
 * Each device of the peer has its own credentials, `AuthStore` and
 * `SignalRepository`, so sessions are per device as on the real network.
 * `attach` registers the server-side answers the client needs to talk to the
 * peer: device lists (`usync`), pre-key bundles (`encrypt` key queries) and
 * group metadata (`w:g2`). Handlers registered later win, and each of them
 * claims the queries that mention its peer, so use one peer per server.
 *
 * @module
 */

export interface FakePeerOptions {
  /** The peer's user JID, for example `15551230002@s.whatsapp.net`. */
  readonly jid: string
  /** Device numbers; defaults to `[0]`, the phone. */
  readonly devices?: ReadonlyArray<number>
}

export interface AttachOptions {
  /** The client under test: its device JID and, optionally, its LID. */
  readonly me: { readonly id: string; readonly lid?: string }
  /**
   * Further devices of the client's own account (full device JIDs) that the
   * server lists next to the client's device. The peer cannot hand out keys
   * for them, so the client skips them after the key query.
   */
  readonly meDevices?: ReadonlyArray<string>
}

/** The client as the peer addresses it. */
export interface ClientTarget {
  /** The client's device JID: where the peer sends and whose session it holds. */
  readonly jid: string
  /** The client's pre-key bundle; needed for the first message only. */
  readonly bundle?: PreKeyBundle
}

export interface StanzaOptions {
  /** The stanza id; generated when absent. */
  readonly id?: string
  /** Seconds since the epoch; the clock's time when absent. */
  readonly timestamp?: number
  /**
   * Further attributes of the `<message>`, which win over the defaults
   * (`from`, `id`, `t`, `type`, `notify`): `category: 'peer'` makes it a peer
   * message, as the phone sends history sync notifications.
   */
  readonly attrs?: Readonly<Record<string, string>>
}

/** One device of the peer. */
export interface PeerDevice {
  readonly jid: string
  readonly creds: AuthCreds
  readonly store: AuthStore['Service']
  readonly repository: SignalRepository['Service']
}

export interface FakePeer {
  /** The user JID (device 0 form). */
  readonly jid: string
  /** The JID of every device, the first being the primary one. */
  readonly deviceJids: ReadonlyArray<string>
  readonly devices: ReadonlyArray<PeerDevice>
  /** The primary device's credentials. */
  readonly creds: AuthCreds
  /** Groups the peer is in, by group JID, with their members' user JIDs. */
  readonly groups: Map<string, ReadonlyArray<string>>
  /** The primary device's bundle with a fresh one-time pre-key kept in its store. */
  readonly preKeyBundle: Effect.Effect<PreKeyBundle>
  /** The bundle of one device, with a fresh one-time pre-key. */
  bundleFor(device: string): Effect.Effect<PreKeyBundle>
  /** Registers the server-side answers for the peer. */
  attach(server: FakeServer, options: AttachOptions): Effect.Effect<void>
  /**
   * Reads a `<message>` the client sent. The `<enc>` addressed to one of the
   * peer's devices is found in `<participants>` (or directly under the stanza,
   * as in a retry resend), decrypted, unpadded, decoded and unwrapped; a sender
   * key distribution inside is processed and removed, and a group `skmsg` is
   * decrypted with it. The sender is `options.from`, else the stanza's `from`,
   * else the client given to `attach`.
   */
  decryptIncoming(
    stanza: BinaryNode,
    options?: { readonly from?: string },
  ): Effect.Effect<{ readonly key: MessageKey; readonly message: Message }>
  /**
   * A 1:1 `<message>` from the peer to the client. Starts a session from
   * `client.bundle` when there is none.
   */
  encryptFor(
    client: ClientTarget,
    message: Message,
    options?: StanzaOptions,
  ): Effect.Effect<BinaryNode>
  /**
   * What the peer sends to a group: our sender key delivered to the client as a
   * 1:1 `pkmsg`/`msg` (`distribution`), and the group `skmsg` (`message`).
   * Deliver the distribution first.
   */
  encryptGroupFor(
    groupJid: string,
    clientJid: string,
    message: Message,
    options?: StanzaOptions & { readonly bundle?: PreKeyBundle },
  ): Effect.Effect<{
    readonly distribution: BinaryNode
    readonly message: BinaryNode
  }>
  /** The `<receipt type=read>` the peer's phone sends for one of the client's messages. */
  readReceipt(
    key: MessageKey,
    options?: { readonly timestamp?: number },
  ): BinaryNode
  /** The delivery `<receipt>` (no type) for one of the client's messages. */
  deliveryReceipt(
    key: MessageKey,
    options?: { readonly timestamp?: number },
  ): BinaryNode
  /**
   * The `<receipt type=retry>` the peer sends when it cannot decrypt a message.
   * With `keys` (a bundle from `preKeyBundle`) it carries them in `<keys>`, so
   * the sender can start a session without asking the server.
   */
  retryReceipt(
    key: MessageKey,
    registrationId: number,
    options?: {
      readonly count?: number
      readonly timestamp?: number
      readonly keys?: PreKeyBundle
    },
  ): BinaryNode
}

/** One-time pre-key ids handed out by `bundleFor` count up from here. */
const FIRST_PRE_KEY_ID = 1000

/** Signal's key bundle type byte. */
const KEY_BUNDLE_TYPE = Uint8Array.of(0x05)

const FIXED_TIMESTAMP = 1_700_000_000

/**
 * The bundle a device publishes. Without `preKey` it is the kind the protocol
 * allows when the one-time keys ran out.
 */
export const bundleFromCreds = (
  creds: AuthCreds,
  preKey?: { readonly keyId: number; readonly publicKey: Uint8Array },
): PreKeyBundle => ({
  registrationId: creds.registrationId,
  identityKey: creds.signedIdentityKey.publicKey,
  signedPreKey: {
    keyId: creds.signedPreKey.keyId,
    publicKey: creds.signedPreKey.keyPair.publicKey,
    signature: creds.signedPreKey.signature,
  },
  ...(preKey === undefined ? {} : { preKey }),
})

// ---------------------------------------------------------------------------
// Stanza builders
// ---------------------------------------------------------------------------

const S_WHATSAPP_NET = Jid.S_WHATSAPP_NET

/** The `<user>` of a key query result for a device with `bundle`. */
const keyUserNode = (jid: string, bundle: PreKeyBundle): BinaryNode =>
  node('user', { jid }, [
    node('registration', {}, encodeBigEndian(bundle.registrationId, 4)),
    node('type', {}, KEY_BUNDLE_TYPE),
    node('identity', {}, bundle.identityKey),
    node('skey', {}, [
      node('id', {}, encodeBigEndian(bundle.signedPreKey.keyId, 3)),
      node('value', {}, bundle.signedPreKey.publicKey),
      node('signature', {}, bundle.signedPreKey.signature),
    ]),
    ...(bundle.preKey === undefined
      ? []
      : [
          node('key', {}, [
            node('id', {}, encodeBigEndian(bundle.preKey.keyId, 3)),
            node('value', {}, bundle.preKey.publicKey),
          ]),
        ]),
  ])

/** The `<keys>` of a retry receipt: the key query's `<user>` without its registration, plus a device identity. */
const retryKeysNode = (bundle: PreKeyBundle): BinaryNode => {
  const user = keyUserNode('', bundle)
  return node('keys', {}, [
    ...children(user, 'type'),
    ...children(user, 'identity'),
    ...children(user, 'key'),
    ...children(user, 'skey'),
    node('device-identity', {}, Uint8Array.of(1, 2, 3)),
  ])
}

/** A `<user>` of a key query result for a device the peer has no keys for. */
const keyErrorNode = (jid: string): BinaryNode =>
  node('user', { jid }, [
    node('error', { code: '401', text: 'not-authorized' }),
  ])

const deviceNumberOf = (jid: string): number =>
  Option.match(Jid.decodeLoose(jid), {
    onNone: () => 0,
    onSome: decoded => decoded.device ?? 0,
  })

/** A `<user>` of a usync result; devices other than 0 carry the key index the client requires. */
const usyncUserNode = (
  jid: string,
  devices: ReadonlyArray<number>,
): BinaryNode =>
  node('user', { jid }, [
    node('devices', {}, [
      node(
        'device-list',
        {},
        devices.map(id =>
          node('device', {
            id: String(id),
            'key-index': id === 0 ? undefined : '1',
          }),
        ),
      ),
    ]),
  ])

const iqResult = (
  request: BinaryNode,
  content: ReadonlyArray<BinaryNode>,
  from: string = S_WHATSAPP_NET,
): BinaryNode =>
  node('iq', { from, type: 'result', id: request.attrs.id }, content)

/** The `jid` attributes of the `<user>` children under `path`. */
const usersAt = (
  stanza: BinaryNode,
  path: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const parent = path.reduce<BinaryNode | undefined>(
    (current, tag) => Option.getOrUndefined(child(current, tag)),
    stanza,
  )
  return children(parent, 'user').flatMap(({ attrs }) =>
    attrs.jid === undefined ? [] : [attrs.jid],
  )
}

// ---------------------------------------------------------------------------
// The peer
// ---------------------------------------------------------------------------

const makeDevice = Effect.fnUntraced(function* (jid: string) {
  const context = yield* Layer.build(
    Layer.provideMerge(SignalRepository.layer, AuthStore.layerMemory),
  )
  const store = Context.get(context, AuthStore)
  const repository = Context.get(context, SignalRepository)
  const creds = yield* AuthCreds.init(Curve.generateKeyPair(), Curve.sign)
  yield* store.saveCreds(creds).pipe(Effect.orDie)
  const nextPreKeyId = yield* Ref.make(FIRST_PRE_KEY_ID)
  return {
    device: { jid, creds, store, repository } satisfies PeerDevice,
    nextPreKeyId,
  }
})

const isMessageType = (type: string | undefined): type is 'pkmsg' | 'msg' =>
  type === 'pkmsg' || type === 'msg'

const die = (message: string) => Effect.die(new Error(`FakePeer: ${message}`))

/**
 * Creates the peer with fresh credentials and an empty store per device. The
 * stores live in the surrounding scope.
 */
export const make = Effect.fn('FakePeer.make')(function* (
  options: FakePeerOptions,
): Effect.fn.Return<FakePeer, never, Scope.Scope | SecureRandom.SecureRandom> {
  const crypto = yield* SecureRandom.SecureRandom
  const provide = <A, E>(
    self: Effect.Effect<A, E, SecureRandom.SecureRandom>,
  ) => Effect.provideService(self, SecureRandom.SecureRandom, crypto)

  const decoded = Jid.decode(options.jid)
  if (Option.isNone(decoded)) return yield* die(`not a JID: ${options.jid}`)
  const user = decoded.value
  const deviceNumbers = options.devices ?? [0]
  const built = yield* Effect.forEach(deviceNumbers, number =>
    makeDevice(Jid.encode(user.user, user.server, number)),
  )
  const devices = built.map(({ device }) => device)
  const primary = devices[0]
  if (primary === undefined) return yield* die('a peer needs a device')
  const deviceJids = devices.map(device => device.jid)
  const userJid = Jid.normalizeUser(options.jid)
  const groups = new Map<string, ReadonlyArray<string>>()
  const client = yield* Ref.make<Option.Option<string>>(Option.none())

  const seconds = Clock.currentTimeMillis.pipe(
    Effect.map(millis => Math.floor(millis / 1000)),
  )

  const bundleFor = (jid: string): Effect.Effect<PreKeyBundle> =>
    Effect.gen(function* () {
      const entry = built.find(({ device }) => device.jid === jid)
      if (entry === undefined) return yield* die(`no device ${jid}`)
      const keyId = yield* Ref.getAndUpdate(entry.nextPreKeyId, id => id + 1)
      const preKey = yield* Curve.generateKeyPair()
      yield* entry.device.store.setKeys({
        'pre-key': { [String(keyId)]: preKey },
      })
      return bundleFromCreds(entry.device.creds, {
        keyId,
        publicKey: preKey.publicKey,
      })
    }).pipe(Effect.orDie, provide)

  // -- server-side answers ---------------------------------------------------

  const attach = Effect.fn('FakePeer.attach')(function* (
    server: FakeServer,
    { me, meDevices = [] }: AttachOptions,
  ) {
    yield* Ref.set(client, Option.some(me.id))
    const mine = (jid: string): boolean =>
      Jid.sameUser(jid, me.id) ||
      (me.lid !== undefined && Jid.sameUser(jid, me.lid))
    const ours = (jid: string): boolean => Jid.sameUser(jid, userJid)
    const ownDevices = [deviceNumberOf(me.id), ...meDevices.map(deviceNumberOf)]

    yield* server.handle(
      stanza =>
        stanza.tag === 'iq' &&
        stanza.attrs.xmlns === 'usync' &&
        stanza.attrs.type === 'get' &&
        usersAt(stanza, ['usync', 'list']).some(jid => ours(jid) || mine(jid)),
      request =>
        Effect.succeed(
          Option.some(
            iqResult(request, [
              node('usync', { mode: 'query' }, [
                node(
                  'list',
                  {},
                  usersAt(request, ['usync', 'list']).map(jid =>
                    usyncUserNode(
                      jid,
                      ours(jid) ? deviceNumbers : mine(jid) ? ownDevices : [],
                    ),
                  ),
                ),
              ]),
            ]),
          ),
        ),
    )

    yield* server.handle(
      stanza =>
        stanza.tag === 'iq' &&
        stanza.attrs.xmlns === 'encrypt' &&
        stanza.attrs.type === 'get' &&
        usersAt(stanza, ['key']).some(ours),
      request =>
        Effect.forEach(usersAt(request, ['key']), jid =>
          deviceJids.includes(jid)
            ? Effect.map(bundleFor(jid), bundle => keyUserNode(jid, bundle))
            : Effect.succeed(keyErrorNode(jid)),
        ).pipe(
          Effect.map(users =>
            Option.some(iqResult(request, [node('list', {}, users)])),
          ),
        ),
    )

    yield* server.handle(
      stanza =>
        stanza.tag === 'iq' &&
        stanza.attrs.xmlns === 'w:g2' &&
        stanza.attrs.type === 'get' &&
        groups.has(stanza.attrs.to ?? ''),
      request => {
        const groupJid = request.attrs.to ?? ''
        const members = groups.get(groupJid) ?? []
        const id = Option.match(Jid.decodeLoose(groupJid), {
          onNone: () => groupJid,
          onSome: group => group.user,
        })
        return Effect.succeed(
          Option.some(
            iqResult(
              request,
              [
                node(
                  'group',
                  {
                    id,
                    subject: 'Test group',
                    creator: userJid,
                    creation: String(FIXED_TIMESTAMP),
                    addressing_mode: 'pn',
                  },
                  members.map(jid => node('participant', { jid })),
                ),
              ],
              groupJid,
            ),
          ),
        )
      },
    )
  })

  // -- receiving -------------------------------------------------------------

  /** `from` is whoever the stanza names as sender, else the attached client. */
  const senderOf = (stanza: BinaryNode, explicit: string | undefined) =>
    Effect.gen(function* () {
      const attached = yield* Ref.get(client)
      const from =
        explicit ?? stanza.attrs.from ?? Option.getOrUndefined(attached)
      return from === undefined
        ? yield* die('do not know who sent this; attach the peer first')
        : from
    })

  const decryptDirect = (device: PeerDevice, from: string, enc: BinaryNode) =>
    Effect.gen(function* () {
      const { type } = enc.attrs
      const bytes = enc.content
      if (!isMessageType(type) || !(bytes instanceof Uint8Array)) {
        return yield* die(`cannot decrypt <enc type=${type}>`)
      }
      const plaintext = yield* device.repository.decryptMessage(
        from,
        type,
        bytes,
      )
      const message = unwrapMessage(
        yield* Effect.fromResult(decodeMessage(plaintext)),
      )
      const distribution = message.senderKeyDistributionMessage
      if (
        distribution?.groupId !== undefined &&
        distribution.axolotlSenderKeyDistributionMessage !== undefined
      ) {
        yield* device.repository.processSenderKeyDistributionMessage(
          distribution.groupId,
          from,
          distribution.axolotlSenderKeyDistributionMessage,
        )
      }
      const { senderKeyDistributionMessage: _distribution, ...content } =
        message
      return content satisfies Message
    })

  /** The group message, decrypted by whichever device holds the sender key. */
  const decryptGroup = (groupJid: string, from: string, enc: BinaryNode) =>
    Effect.gen(function* () {
      const bytes = enc.content
      if (!(bytes instanceof Uint8Array)) return yield* die('empty skmsg')
      const attempt = (device: PeerDevice) =>
        device.repository.decryptGroupMessage(groupJid, from, bytes)
      const plaintext = yield* devices
        .slice(1)
        .reduce(
          (previous, device) => Effect.catch(previous, () => attempt(device)),
          attempt(primary),
        )
      return unwrapMessage(yield* Effect.fromResult(decodeMessage(plaintext)))
    })

  const decryptIncoming: FakePeer['decryptIncoming'] = (stanza, opts) =>
    Effect.gen(function* () {
      const from = yield* senderOf(stanza, opts?.from)
      const target = stanza.attrs.to ?? ''
      const inGroup = Jid.isGroup(target)
      const addressed = children(
        Option.getOrUndefined(child(stanza, 'participants')),
        'to',
      ).flatMap(entry => {
        const device = devices.find(d => d.jid === entry.attrs.jid)
        return device === undefined
          ? []
          : children(entry, 'enc').map(enc => ({ device, enc }))
      })
      const direct = children(stanza, 'enc')
        .filter(enc => enc.attrs.type !== 'skmsg')
        .map(enc => ({
          device: devices.find(d => d.jid === target) ?? primary,
          enc,
        }))
      // Distributions must be processed before the group message is read.
      const parts: Array<Message> = []
      for (const { device, enc } of [...addressed, ...direct]) {
        parts.push(yield* decryptDirect(device, from, enc))
      }
      for (const enc of children(stanza, 'enc')) {
        if (enc.attrs.type === 'skmsg') {
          parts.push(yield* decryptGroup(target, from, enc))
        }
      }
      if (parts.length === 0) return yield* die('nothing addressed to the peer')
      const message = parts.reduce<Message>(
        (merged, part) => ({ ...merged, ...part }),
        {},
      )
      return {
        key: {
          remoteJid: inGroup ? target : Jid.normalizeUser(from) || from,
          fromMe: false,
          id: stanza.attrs.id ?? '',
          ...(inGroup ? { participant: from } : {}),
        },
        message,
      }
    }).pipe(Effect.orDie)

  // -- sending ---------------------------------------------------------------

  const encryptFor: FakePeer['encryptFor'] = (target, message, opts) =>
    Effect.gen(function* () {
      const { repository } = primary
      if (!(yield* repository.hasSession(target.jid))) {
        if (target.bundle === undefined) {
          return yield* die(
            `no session with ${target.jid} and no bundle to start one`,
          )
        }
        yield* repository.injectE2ESession(target.jid, target.bundle)
      }
      const sent = yield* repository.encryptMessage(
        target.jid,
        yield* encodeMessage(message),
      )
      return node(
        'message',
        {
          from: primary.jid,
          id: opts?.id ?? (yield* generateMessageId(primary.jid)),
          t: String(opts?.timestamp ?? (yield* seconds)),
          type: 'text',
          notify: 'Peer',
          ...opts?.attrs,
        },
        [encNode({ type: sent.type, ciphertext: sent.ciphertext })],
      )
    }).pipe(Effect.orDie, provide)

  const encryptGroupFor: FakePeer['encryptGroupFor'] = (
    groupJid,
    clientJid,
    message,
    opts,
  ) =>
    Effect.gen(function* () {
      const sent = yield* primary.repository.encryptGroupMessage(
        groupJid,
        primary.jid,
        yield* encodeMessage(message),
      )
      const distribution = yield* encryptFor(
        {
          jid: clientJid,
          ...(opts?.bundle === undefined ? {} : { bundle: opts.bundle }),
        },
        senderKeyDistributionMessage(
          groupJid,
          sent.senderKeyDistributionMessage,
        ),
      )
      return {
        distribution,
        message: node(
          'message',
          {
            from: groupJid,
            participant: primary.jid,
            id: opts?.id ?? (yield* generateMessageId(primary.jid)),
            t: String(opts?.timestamp ?? (yield* seconds)),
            type: 'text',
            notify: 'Peer',
            ...opts?.attrs,
          },
          [encNode({ type: 'skmsg', ciphertext: sent.ciphertext })],
        ),
      }
    }).pipe(Effect.orDie, provide)

  // -- receipts --------------------------------------------------------------

  /** A receipt as the server delivers it: from the peer, or from the group naming the peer. */
  const receipt = (
    key: MessageKey,
    type: string | undefined,
    timestamp: number | undefined,
  ): BinaryNode => {
    const inGroup = Jid.isGroup(key.remoteJid)
    return node('receipt', {
      from: inGroup ? key.remoteJid : primary.jid,
      participant: inGroup ? primary.jid : undefined,
      id: key.id,
      t: String(timestamp ?? FIXED_TIMESTAMP),
      type,
    })
  }

  const retryReceipt: FakePeer['retryReceipt'] = (
    key,
    registrationId,
    opts,
  ) => {
    const base = receipt(key, 'retry', opts?.timestamp)
    return node('receipt', { ...base.attrs }, [
      node('retry', {
        count: String(opts?.count ?? 1),
        id: key.id,
        t: base.attrs.t,
        v: '1',
        error: '0',
      }),
      node('registration', {}, encodeBigEndian(registrationId, 4)),
      ...(opts?.keys === undefined ? [] : [retryKeysNode(opts.keys)]),
    ])
  }

  return {
    jid: userJid,
    deviceJids,
    devices,
    creds: primary.creds,
    groups,
    preKeyBundle: bundleFor(primary.jid),
    bundleFor,
    attach,
    decryptIncoming,
    encryptFor,
    encryptGroupFor,
    readReceipt: (key, opts) => receipt(key, 'read', opts?.timestamp),
    deliveryReceipt: (key, opts) => receipt(key, undefined, opts?.timestamp),
    retryReceipt,
  }
})

/** The text of a decoded message (`conversation` or `extendedTextMessage`); handy in assertions. */
export const textOf = (message: Message): string | undefined => {
  const content = unwrapMessage(message)
  return content.conversation ?? content.extendedTextMessage?.text
}
