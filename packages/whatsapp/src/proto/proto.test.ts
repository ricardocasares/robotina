import { Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

import type * as Protobuf from '../Protobuf'
import * as fixtures from '../fixtures/proto'
import {
  ADVDeviceIdentity,
  ADVEncryptionType,
  ADVKeyIndexList,
  ADVSignedDeviceIdentity,
  ADVSignedDeviceIdentityHMAC,
  CertChain,
  ClientPayload,
  ConnectReason,
  ConnectType,
  DNSResolutionMethod,
  DeviceProps,
  FontType,
  HandshakeMessage,
  Message,
  NoiseCertificateDetails,
  Platform,
  PlatformType,
  PreKeyWhisperMessage,
  PreviewType,
  ProtocolMessageType,
  ReleaseChannel,
  SenderKeyDistributionMessage,
  SenderKeyMessage,
  WebMessageInfo,
  WebMessageInfoStatus,
  WebMessageInfoStubType,
  WebSubPlatform,
  WhisperMessage,
} from './index'

/** Deterministic filler bytes, so the values below match the generator's. */
const seq = (length: number, seed: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => (seed + i * 31) & 0xff)

const fromHex = (text: string): Uint8Array => hexToBytes(text)

/**
 * The fixture holds protobufjs' encoding of `value`: ours must be byte for
 * byte identical, and decoding it must give `value` back.
 */
const matchesProtobufjs = <T>(
  message: Protobuf.Message<T>,
  value: T,
  expectedHex: string,
): void => {
  assert.strictEqual(bytesToHex(message.encode(value)), expectedHex)
  assert.deepStrictEqual(
    Result.getOrThrow(message.decode(fromHex(expectedHex))),
    value,
  )
}

const detailsBytes = fromHex(fixtures.noiseCertificateDetails)
const intermediateDetailsBytes = fromHex(
  fixtures.noiseCertificateDetailsIntermediate,
)
const devicePropsBytes = fromHex(fixtures.deviceProps)

const clientHello: HandshakeMessage = { clientHello: { ephemeral: seq(32, 1) } }

const serverHello: HandshakeMessage = {
  serverHello: {
    ephemeral: seq(32, 2),
    static: seq(48, 3),
    payload: seq(120, 4),
  },
}

const clientFinish: HandshakeMessage = {
  clientFinish: { static: seq(48, 5), payload: seq(96, 6) },
}

const noiseCertificateDetails: NoiseCertificateDetails = {
  serial: 1,
  issuerSerial: 0,
  key: seq(32, 7),
  notBefore: 1688169600n,
  notAfter: 4102444800n,
}

const certChain: CertChain = {
  leaf: { details: detailsBytes, signature: seq(64, 8) },
  intermediate: { details: intermediateDetailsBytes, signature: seq(64, 9) },
}

const deviceProps: DeviceProps = {
  os: 'Mac OS',
  version: { primary: 10, secondary: 15, tertiary: 7 },
  platformType: PlatformType.DESKTOP,
  requireFullSync: true,
  historySyncConfig: {
    fullSyncDaysLimit: 365,
    fullSyncSizeMbLimit: 102400,
    storageQuotaMb: 102400,
    inlineInitialPayloadInE2EeMsg: true,
    recentSyncDaysLimit: 30,
    supportCallLogHistory: false,
    supportBotUserAgentChatHistory: true,
    supportCagReactionsAndPolls: true,
    supportGroupHistory: true,
    thumbnailSyncDaysLimit: 0,
  },
}

const registrationPayload: ClientPayload = {
  username: 5511999998888n,
  passive: false,
  userAgent: {
    platform: Platform.WEB,
    appVersion: { primary: 2, secondary: 3000, tertiary: 1029496320 },
    mcc: '000',
    mnc: '000',
    osVersion: '0.1',
    device: 'Desktop',
    osBuildNumber: '0.1',
    releaseChannel: ReleaseChannel.RELEASE,
    localeLanguageIso6391: 'en',
    localeCountryIso31661Alpha2: 'US',
  },
  webInfo: { webSubPlatform: WebSubPlatform.WEB_BROWSER },
  pushName: 'Álvaro 🚀',
  connectType: ConnectType.WIFI_UNKNOWN,
  connectReason: ConnectReason.USER_ACTIVATED,
  device: 3,
  devicePairingData: {
    eRegid: Uint8Array.of(0x00, 0x00, 0x30, 0x39),
    eKeytype: Uint8Array.of(5),
    eIdent: seq(32, 10),
    eSkeyId: Uint8Array.of(0, 0, 1),
    eSkeyVal: seq(32, 11),
    eSkeySig: seq(64, 12),
    buildHash: seq(16, 13),
    deviceProps: devicePropsBytes,
  },
  pull: false,
  lidDbMigrated: true,
}

const numericPayload: ClientPayload = {
  sessionId: -12345,
  connectionSequenceInfo: 7,
  shards: [1, -1, 300],
  lc: -5,
  yearClass: 2023,
  connectAttemptCount: 3,
  fbAppId: 18446744073709551615n,
  dnsSource: { dnsMethod: DNSResolutionMethod.MNS, appCached: true },
  interopData: { accountId: 9007199254740993n, enableReadReceipts: false },
}

const advSignedDeviceIdentity: ADVSignedDeviceIdentity = {
  details: seq(40, 14),
  accountSignatureKey: seq(32, 15),
  accountSignature: seq(64, 16),
  deviceSignature: seq(64, 17),
}

const advSignedDeviceIdentityHmac: ADVSignedDeviceIdentityHMAC = {
  details: seq(40, 18),
  hmac: seq(32, 19),
  accountType: ADVEncryptionType.HOSTED,
}

const advDeviceIdentity: ADVDeviceIdentity = {
  rawId: 4294967295,
  timestamp: 1700000000n,
  keyIndex: 3,
  accountType: ADVEncryptionType.E2EE,
  deviceType: ADVEncryptionType.HOSTED,
}

const advKeyIndexList: ADVKeyIndexList = {
  rawId: 123456,
  timestamp: 1700000000n,
  currentIndex: 2,
  validIndexes: [0, 1, 2, 127, 128, 16384],
  accountType: ADVEncryptionType.E2EE,
}

const extendedText: Message = {
  extendedTextMessage: {
    text: 'hey @alice @bob, see https://example.com',
    matchedText: 'https://example.com',
    description: 'An example',
    title: 'Example Domain',
    textArgb: 4278190080,
    backgroundArgb: 4294967295,
    font: FontType.SYSTEM_BOLD,
    previewType: PreviewType.IMAGE,
    jpegThumbnail: seq(20, 20),
    contextInfo: {
      stanzaId: '3EB0C767D0A1F2E8B1C4',
      participant: '5511999998888@s.whatsapp.net',
      quotedMessage: { conversation: 'original text' },
      remoteJid: '120363025246125486@g.us',
      mentionedJid: [
        '5511999990001@s.whatsapp.net',
        '5511999990002@s.whatsapp.net',
        '123456789@lid',
      ],
      forwardingScore: 2,
      isForwarded: true,
      expiration: 604800,
      ephemeralSettingTimestamp: -1700000000n,
      ephemeralSharedSecret: seq(32, 21),
    },
    doNotPlayInline: false,
  },
  messageContextInfo: {
    deviceListMetadata: {
      senderKeyHash: seq(10, 22),
      senderTimestamp: 1700000001n,
      senderKeyIndexes: [1, 2, 300],
      senderAccountType: ADVEncryptionType.E2EE,
      receiverAccountType: ADVEncryptionType.HOSTED,
      recipientKeyHash: seq(10, 23),
      recipientTimestamp: 1700000002n,
      recipientKeyIndexes: [4],
    },
    deviceListMetadataVersion: 2,
    messageSecret: seq(32, 24),
  },
}

const deviceSent: Message = {
  deviceSentMessage: {
    destinationJid: '5511999990001@s.whatsapp.net',
    message: {
      extendedTextMessage: {
        text: 'quoted reply',
        contextInfo: {
          stanzaId: 'ABCDEF',
          quotedMessage: { conversation: 'innermost' },
        },
      },
      messageContextInfo: {
        deviceListMetadataVersion: 2,
        messageSecret: seq(32, 25),
      },
    },
    phash: '2:AbCdEfGh',
  },
  messageContextInfo: { deviceListMetadataVersion: 2 },
}

const ephemeralMessage: Message = {
  ephemeralMessage: {
    message: {
      viewOnceMessage: { message: { conversation: 'view once, ephemeral' } },
    },
  },
}

const editedMessage: Message = {
  editedMessage: {
    message: {
      protocolMessage: {
        key: {
          remoteJid: '5511999990001@s.whatsapp.net',
          fromMe: true,
          id: '3EB0AAAA',
        },
        type: ProtocolMessageType.MESSAGE_EDIT,
        editedMessage: { conversation: 'edited text' },
        timestampMs: 1700000000123n,
      },
    },
  },
}

const reactionMessage: Message = {
  reactionMessage: {
    key: {
      remoteJid: '120363025246125486@g.us',
      fromMe: false,
      id: '3EB0BBBB',
      participant: '5511999990001@s.whatsapp.net',
    },
    text: '👍',
    senderTimestampMs: 1700000000456n,
  },
}

const revoke: Message = {
  protocolMessage: {
    key: {
      remoteJid: '5511999990001@s.whatsapp.net',
      fromMe: true,
      id: '3EB0CCCC',
    },
    type: ProtocolMessageType.REVOKE,
  },
}

const webMessageInfo: WebMessageInfo = {
  key: {
    remoteJid: '120363025246125486@g.us',
    fromMe: false,
    id: '3EB0DDDD',
    participant: '5511999990001@s.whatsapp.net',
  },
  message: { conversation: 'hello group' },
  messageTimestamp: 1700000000n,
  status: WebMessageInfoStatus.READ,
  participant: '5511999990001@s.whatsapp.net',
  pushName: 'Alice',
  messageStubType: WebMessageInfoStubType.GROUP_PARTICIPANT_ADD,
  messageStubParameters: [
    '5511999990002@s.whatsapp.net',
    '5511999990003@s.whatsapp.net',
  ],
}

const whisperMessage: WhisperMessage = {
  ephemeralKey: Uint8Array.of(5, ...seq(32, 26)),
  counter: 7,
  previousCounter: 3,
  ciphertext: seq(48, 27),
}

const preKeyWhisperMessage: PreKeyWhisperMessage = {
  registrationId: 16380,
  preKeyId: 31337,
  signedPreKeyId: 2,
  baseKey: Uint8Array.of(5, ...seq(32, 28)),
  identityKey: Uint8Array.of(5, ...seq(32, 29)),
  message: seq(90, 30),
}

const senderKeyDistributionMessage: SenderKeyDistributionMessage = {
  id: 1234567,
  iteration: 42,
  chainKey: seq(32, 31),
  signingKey: Uint8Array.of(5, ...seq(32, 32)),
}

const senderKeyMessage: SenderKeyMessage = {
  id: 1234567,
  iteration: 43,
  ciphertext: seq(64, 33),
}

describe('Handshake', () => {
  it('encodes a client hello like protobufjs', () => {
    matchesProtobufjs(HandshakeMessage, clientHello, fixtures.clientHello)
  })

  it('encodes a server hello like protobufjs', () => {
    matchesProtobufjs(HandshakeMessage, serverHello, fixtures.serverHello)
  })

  it('encodes a client finish like protobufjs', () => {
    matchesProtobufjs(HandshakeMessage, clientFinish, fixtures.clientFinish)
  })

  it('encodes certificate details like protobufjs', () => {
    matchesProtobufjs(
      NoiseCertificateDetails,
      noiseCertificateDetails,
      fixtures.noiseCertificateDetails,
    )
  })

  it('encodes a certificate chain like protobufjs', () => {
    matchesProtobufjs(CertChain, certChain, fixtures.certChain)
  })

  it('decodes the certificate details a chain carries', () => {
    const chain = Result.getOrThrow(
      CertChain.decode(fromHex(fixtures.certChain)),
    )
    assert.deepStrictEqual(
      Result.getOrThrow(
        NoiseCertificateDetails.decode(chain.leaf?.details ?? new Uint8Array()),
      ),
      noiseCertificateDetails,
    )
  })
})

describe('ClientPayload', () => {
  it('encodes a registration payload like protobufjs', () => {
    matchesProtobufjs(
      ClientPayload,
      registrationPayload,
      fixtures.registrationPayload,
    )
  })

  it('carries a uint64 username above 2^32 intact', () => {
    const decoded = Result.getOrThrow(
      ClientPayload.decode(fromHex(fixtures.registrationPayload)),
    )
    assert.strictEqual(decoded.username, 5511999998888n)
  })

  it('encodes negative, packed and 64-bit fields like protobufjs', () => {
    matchesProtobufjs(ClientPayload, numericPayload, fixtures.numericPayload)
  })

  it('encodes device properties like protobufjs', () => {
    matchesProtobufjs(DeviceProps, deviceProps, fixtures.deviceProps)
  })

  it('embeds the encoded device properties in the pairing data', () => {
    const decoded = Result.getOrThrow(
      ClientPayload.decode(fromHex(fixtures.registrationPayload)),
    )
    const props = Result.getOrThrow(
      DeviceProps.decode(
        decoded.devicePairingData?.deviceProps ?? new Uint8Array(),
      ),
    )
    assert.deepStrictEqual(props, deviceProps)
  })

  it('skips fields it does not know', () => {
    // appended: field 99 (varint 255) and field 100 (length-delimited "abc")
    const withUnknown =
      fixtures.registrationPayload + '9806ff01' + 'a206' + '03' + '616263'
    assert.deepStrictEqual(
      Result.getOrThrow(ClientPayload.decode(fromHex(withUnknown))),
      registrationPayload,
    )
  })

  it('types usernames as bigint and platforms as the enum', () => {
    // @ts-expect-error username is a uint64, so a bigint
    const _number: ClientPayload = { username: 5 }
    // @ts-expect-error 99 is not a Platform
    const _platform: ClientPayload = { userAgent: { platform: 99 } }
    assert.strictEqual(Platform.WEB, 14)
  })
})

describe('Adv', () => {
  it('encodes a signed device identity like protobufjs', () => {
    matchesProtobufjs(
      ADVSignedDeviceIdentity,
      advSignedDeviceIdentity,
      fixtures.advSignedDeviceIdentity,
    )
  })

  it('encodes a signed device identity HMAC like protobufjs', () => {
    matchesProtobufjs(
      ADVSignedDeviceIdentityHMAC,
      advSignedDeviceIdentityHmac,
      fixtures.advSignedDeviceIdentityHmac,
    )
  })

  it('encodes a device identity like protobufjs', () => {
    matchesProtobufjs(
      ADVDeviceIdentity,
      advDeviceIdentity,
      fixtures.advDeviceIdentity,
    )
  })

  it('encodes a packed key index list like protobufjs', () => {
    matchesProtobufjs(
      ADVKeyIndexList,
      advKeyIndexList,
      fixtures.advKeyIndexList,
    )
  })
})

describe('Message', () => {
  it('encodes extended text with context info and mentions like protobufjs', () => {
    matchesProtobufjs(Message, extendedText, fixtures.extendedText)
  })

  it('keeps repeated mentions in order', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.extendedText)),
    )
    assert.deepStrictEqual(
      decoded.extendedTextMessage?.contextInfo?.mentionedJid,
      [
        '5511999990001@s.whatsapp.net',
        '5511999990002@s.whatsapp.net',
        '123456789@lid',
      ],
    )
  })

  it('encodes a device-sent message wrapping another message like protobufjs', () => {
    matchesProtobufjs(Message, deviceSent, fixtures.deviceSent)
  })

  it('reaches the innermost quoted message through the recursion', () => {
    const decoded = Result.getOrThrow(
      Message.decode(fromHex(fixtures.deviceSent)),
    )
    assert.strictEqual(
      decoded.deviceSentMessage?.message?.extendedTextMessage?.contextInfo
        ?.quotedMessage?.conversation,
      'innermost',
    )
  })

  it('encodes future-proof wrappers like protobufjs', () => {
    matchesProtobufjs(Message, ephemeralMessage, fixtures.ephemeralMessage)
    matchesProtobufjs(Message, editedMessage, fixtures.editedMessage)
  })

  it('encodes a reaction like protobufjs', () => {
    matchesProtobufjs(Message, reactionMessage, fixtures.reactionMessage)
  })

  it('writes a zero-valued enum that is present (REVOKE)', () => {
    matchesProtobufjs(Message, revoke, fixtures.revoke)
  })

  it('encodes a web message info like protobufjs', () => {
    matchesProtobufjs(WebMessageInfo, webMessageInfo, fixtures.webMessageInfo)
  })

  it('keeps a uint64 timestamp beyond 2^53 exact', () => {
    const timestamp = 2n ** 53n + 1n
    const bytes = WebMessageInfo.encode({ messageTimestamp: timestamp })
    assert.strictEqual(
      Result.getOrThrow(WebMessageInfo.decode(bytes)).messageTimestamp,
      timestamp,
    )
  })

  it('round-trips a Message with only a conversation', () => {
    const value: Message = { conversation: 'hi' }
    assert.strictEqual(bytesToHex(Message.encode(value)), '0a026869')
    assert.deepStrictEqual(
      Result.getOrThrow(Message.decode(Message.encode(value))),
      value,
    )
  })
})

describe('Signal', () => {
  it('encodes a WhisperMessage like libsignal', () => {
    matchesProtobufjs(WhisperMessage, whisperMessage, fixtures.whisperMessage)
  })

  it('encodes a PreKeyWhisperMessage like libsignal', () => {
    matchesProtobufjs(
      PreKeyWhisperMessage,
      preKeyWhisperMessage,
      fixtures.preKeyWhisperMessage,
    )
  })

  it('encodes a SenderKeyDistributionMessage like protobufjs', () => {
    matchesProtobufjs(
      SenderKeyDistributionMessage,
      senderKeyDistributionMessage,
      fixtures.senderKeyDistributionMessage,
    )
  })

  it('encodes a SenderKeyMessage like protobufjs', () => {
    matchesProtobufjs(
      SenderKeyMessage,
      senderKeyMessage,
      fixtures.senderKeyMessage,
    )
  })

  it('round-trips a WhisperMessage', () => {
    const decoded = Result.getOrThrow(
      WhisperMessage.decode(WhisperMessage.encode(whisperMessage)),
    )
    assert.deepStrictEqual(decoded, whisperMessage)
  })

  it('round-trips a PreKeyWhisperMessage with and without a one-time pre-key', () => {
    const { preKeyId: _preKeyId, ...withoutPreKey } = preKeyWhisperMessage
    for (const value of [preKeyWhisperMessage, withoutPreKey]) {
      const decoded = Result.getOrThrow(
        PreKeyWhisperMessage.decode(PreKeyWhisperMessage.encode(value)),
      )
      assert.deepStrictEqual(decoded, value)
    }
    assert.strictEqual(
      Result.getOrThrow(
        PreKeyWhisperMessage.decode(PreKeyWhisperMessage.encode(withoutPreKey)),
      ).preKeyId,
      undefined,
    )
  })

  it('wraps a PreKeyWhisperMessage around an encoded WhisperMessage', () => {
    const inner = WhisperMessage.encode(whisperMessage)
    const outer = PreKeyWhisperMessage.encode({
      ...preKeyWhisperMessage,
      message: inner,
    })
    const decoded = Result.getOrThrow(PreKeyWhisperMessage.decode(outer))
    assert.deepStrictEqual(
      Result.getOrThrow(
        WhisperMessage.decode(decoded.message ?? new Uint8Array()),
      ),
      whisperMessage,
    )
  })
})
