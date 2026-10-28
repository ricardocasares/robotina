import { Context, Duration, Effect, Result } from 'effect'
import { Hex } from 'effect/encoding'

/** `[os, browser, version]`, as WhatsApp Web describes the companion. */
export type BrowserDescription = readonly [
  os: string,
  browser: string,
  version: string,
]

/** The WhatsApp Web version advertised during the handshake. */
export type Version = readonly [
  primary: number,
  secondary: number,
  tertiary: number,
]

export interface WhatsAppConfigService {
  /** WebSocket endpoint of the multi-device gateway. */
  readonly url: string
  readonly version: Version
  readonly browser: BrowserDescription
  /** ISO 3166-1 alpha-2 country code advertised in the user agent. */
  readonly countryCode: string
  /** Time allowed for the WebSocket to open and the Noise handshake to finish. */
  readonly connectTimeout: Duration.Duration
  /** Interval between keep-alive pings; silence for `keepAliveInterval + 5s` closes the connection. */
  readonly keepAliveInterval: Duration.Duration
  /** Default time to wait for the reply to an IQ query. */
  readonly queryTimeout: Duration.Duration
  /** How long each QR code stays valid before the next `ref` is shown. */
  readonly qrTimeout: Duration.Duration
  /** Public key that must have signed the intermediate noise certificate. */
  readonly noiseRootPublicKey: Uint8Array
  readonly syncFullHistory: boolean
  readonly markOnlineOnConnect: boolean
  /**
   * The media CDN host that serves a `directPath` when downloading. Uploads go
   * to the hosts the server lists in its `media_conn` reply instead.
   */
  readonly mediaHost: string
  /**
   * Time allowed for one media upload attempt (the request and its reply);
   * when it passes, the next upload host is tried.
   */
  readonly mediaUploadTimeout: Duration.Duration
}

/** WhatsApp's long-term certificate root (`WhatsAppLongTerm1`). */
export const WA_ROOT_PUBLIC_KEY: Uint8Array = Result.getOrThrow(
  Hex.decode(
    '142375574d0a587166aae71ebe516437c4a28b73e3695c6ce1f7f9545da8ee6b',
  ),
)

export const defaultConfig: WhatsAppConfigService = {
  url: 'wss://web.whatsapp.com/ws/chat',
  version: [2, 3000, 1043857760],
  browser: ['Mac OS', 'Chrome', '14.4.1'],
  countryCode: 'US',
  connectTimeout: Duration.seconds(20),
  keepAliveInterval: Duration.seconds(30),
  queryTimeout: Duration.seconds(60),
  qrTimeout: Duration.seconds(60),
  noiseRootPublicKey: WA_ROOT_PUBLIC_KEY,
  syncFullHistory: false,
  markOnlineOnConnect: true,
  mediaHost: 'mmg.whatsapp.net',
  mediaUploadTimeout: Duration.seconds(30),
}

/**
 * Client configuration with production defaults. Read it with
 * `yield* WhatsAppConfig` and override pieces with `withConfig`, for example
 * to point the client at a test server.
 */
export const WhatsAppConfig = Context.Reference<WhatsAppConfigService>(
  '@robotina/whatsapp/WhatsAppConfig',
  { defaultValue: () => defaultConfig },
)

/**
 * Runs `self` with the given configuration fields replaced.
 *
 * ```ts
 * program.pipe(withConfig({ noiseRootPublicKey: fakeServer.rootPublicKey }))
 * ```
 */
export const withConfig =
  (patch: Partial<WhatsAppConfigService>) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.updateService(self, WhatsAppConfig, current => ({
      ...current,
      ...patch,
    }))
