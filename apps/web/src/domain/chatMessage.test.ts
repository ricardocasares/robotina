import { Option, Schema, pipe } from 'effect'
import { describe, expect, test } from 'vitest'

import { Proto } from '@robotina/whatsapp'
import type { MessageKey, StoredMessage } from '@robotina/whatsapp'

import {
  ChatMessage,
  type DeliveryStatus,
  MessageContent,
  downloadsOnRequest,
  fromStored,
  idOf,
  isBubble,
  previewText,
  sameKey,
  showsMedia,
  statusFromCode,
  withoutThumbnail,
} from './chatMessage'

const PERSON = '5491112345678@s.whatsapp.net'
const GROUP = '120363025246125486@g.us'
const MEMBER = '5491187654321@s.whatsapp.net'
const NOW = 1_700_000_000

const messageKey = (
  id: string,
  fields: Readonly<{
    remoteJid?: string
    fromMe?: boolean
    participant?: string
  }> = {},
): MessageKey => ({
  remoteJid: fields.remoteJid ?? PERSON,
  fromMe: fields.fromMe ?? false,
  id,
  ...(fields.participant === undefined
    ? {}
    : { participant: fields.participant }),
})

const stored = (overrides: Partial<StoredMessage> = {}): StoredMessage => ({
  key: messageKey('ID1'),
  timestamp: NOW,
  status: Proto.WebMessageInfoStatus.READ,
  ...overrides,
})

const storedWith = (
  message: Proto.Message,
  overrides: Partial<StoredMessage> = {},
): StoredMessage =>
  stored({ message: Proto.Message.encode(message), ...overrides })

const contentOf = (message: StoredMessage): Option.Option<MessageContent> =>
  pipe(
    fromStored(message),
    Option.map(chatMessage => chatMessage.content),
  )

const expectContent = (message: StoredMessage, expected: MessageContent) => {
  expect(contentOf(message)).toEqual(Option.some(expected))
}

const expectedMessage = (
  overrides: Partial<ChatMessage> = {},
): ChatMessage => ({
  key: messageKey('ID1'),
  chatJid: Schema.decodeSync(ChatMessage.fields.chatJid)(PERSON),
  timestamp: NOW,
  isFromMe: false,
  maybeSender: Option.some(
    Schema.decodeSync(ChatMessage.fields.chatJid)(PERSON),
  ),
  maybePushName: Option.none(),
  status: 'Read',
  content: MessageContent.Text({ text: 'hi' }),
  ...overrides,
})

describe('statusFromCode', () => {
  test.each<[number, DeliveryStatus]>([
    [Proto.WebMessageInfoStatus.ERROR, 'Error'],
    [Proto.WebMessageInfoStatus.PENDING, 'Pending'],
    [Proto.WebMessageInfoStatus.SERVER_ACK, 'Sent'],
    [Proto.WebMessageInfoStatus.DELIVERY_ACK, 'Delivered'],
    [Proto.WebMessageInfoStatus.READ, 'Read'],
    [Proto.WebMessageInfoStatus.PLAYED, 'Played'],
  ])('code %i is %s', (code, expected) => {
    expect(statusFromCode(code)).toBe(expected)
  })

  test.each([6, 99, -1, 1.5])('the unknown code %s reads as Pending', code => {
    expect(statusFromCode(code)).toBe('Pending')
  })
})

describe('fromStored: the envelope', () => {
  test('an incoming 1:1 text message', () => {
    const message = storedWith(
      { conversation: 'hi' },
      {
        pushName: 'Ana',
        status: Proto.WebMessageInfoStatus.DELIVERY_ACK,
        timestamp: NOW + 5,
      },
    )

    expect(fromStored(message)).toEqual(
      Option.some(
        expectedMessage({
          timestamp: NOW + 5,
          maybePushName: Option.some('Ana'),
          status: 'Delivered',
        }),
      ),
    )
  })

  test('a message from me has no sender, and no push name when the store has none', () => {
    const message = storedWith(
      { conversation: 'hi' },
      { key: messageKey('ID2', { fromMe: true }) },
    )

    expect(fromStored(message)).toEqual(
      Option.some(
        expectedMessage({
          key: messageKey('ID2', { fromMe: true }),
          isFromMe: true,
          maybeSender: Option.none(),
          maybePushName: Option.none(),
        }),
      ),
    )
  })

  test('a group message is from its participant, device suffix stripped', () => {
    const key = messageKey('ID3', {
      remoteJid: GROUP,
      participant: '5491187654321:12@s.whatsapp.net',
    })
    const decoded = fromStored(storedWith({ conversation: 'hi' }, { key }))

    expect(
      pipe(
        decoded,
        Option.map(message => [message.chatJid, message.maybeSender]),
      ),
    ).toEqual(Option.some([GROUP, Option.some(MEMBER)]))
    expect(
      pipe(
        decoded,
        Option.map(message => message.key),
      ),
    ).toEqual(Option.some(key))
  })

  test('a group message whose participant is not a chat JID has no sender', () => {
    const key = messageKey('ID4', {
      remoteJid: GROUP,
      participant: 'not a jid',
    })

    expect(
      pipe(
        fromStored(storedWith({ conversation: 'hi' }, { key })),
        Option.map(message => message.maybeSender),
      ),
    ).toEqual(Option.some(Option.none()))
  })

  test('my own message in a group has no sender even with a participant', () => {
    const key = messageKey('ID5', {
      remoteJid: GROUP,
      fromMe: true,
      participant: MEMBER,
    })

    expect(
      pipe(
        fromStored(storedWith({ conversation: 'hi' }, { key })),
        Option.map(message => message.maybeSender),
      ),
    ).toEqual(Option.some(Option.none()))
  })

  test('the chat JID is normalised and the key stays as stored', () => {
    const key = messageKey('ID6', { remoteJid: '5491112345678:7@c.us' })
    const decoded = fromStored(storedWith({ conversation: 'hi' }, { key }))

    expect(
      pipe(
        decoded,
        Option.map(message => [message.chatJid, message.key.remoteJid]),
      ),
    ).toEqual(Option.some([PERSON, '5491112345678:7@c.us']))
  })

  test.each(['', 'nobody', 'user@example.com', '@s.whatsapp.net'])(
    'the remote JID %j is not a chat, so there is no message',
    remoteJid => {
      expect(
        fromStored(
          storedWith(
            { conversation: 'hi' },
            { key: messageKey('ID7', { remoteJid }) },
          ),
        ),
      ).toEqual(Option.none())
    },
  )

  test('a decoded message conforms to the ChatMessage Schema', () => {
    const isChatMessage = Schema.is(ChatMessage)
    const messages = [
      stored(),
      storedWith({ conversation: 'hi' }, { pushName: 'Ana' }),
      storedWith({ imageMessage: { caption: 'x' } }),
      stored({ stubType: 27, stubParameters: ['a'] }),
      stored({ message: Uint8Array.of(0xff, 0xff, 0xff, 0xff) }),
    ]

    expect(
      messages.map(message =>
        pipe(fromStored(message), Option.map(isChatMessage)),
      ),
    ).toEqual(messages.map(() => Option.some(true)))
  })
})

describe('fromStored: text', () => {
  test('a conversation is Text, kept as written', () => {
    expectContent(
      storedWith({ conversation: '  hi\n there  ' }),
      MessageContent.Text({ text: '  hi\n there  ' }),
    )
  })

  test('an empty conversation is still Text', () => {
    expectContent(
      storedWith({ conversation: '' }),
      MessageContent.Text({ text: '' }),
    )
  })

  test('an extended text message is Text', () => {
    expectContent(
      storedWith({
        extendedTextMessage: { text: 'see https://example.com', title: 'x' },
      }),
      MessageContent.Text({ text: 'see https://example.com' }),
    )
  })

  test('an extended text message without text is Unsupported', () => {
    expectContent(
      storedWith({ extendedTextMessage: { matchedText: 'https://x.test' } }),
      MessageContent.Unsupported({ kind: 'extendedTextMessage' }),
    )
  })
})

describe('fromStored: media', () => {
  test('an image with a caption', () => {
    expectContent(
      storedWith({ imageMessage: { caption: ' x ', mimetype: 'image/jpeg' } }),
      MessageContent.Image({
        maybeCaption: Option.some(' x '),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('an image without a caption', () => {
    expectContent(
      storedWith({ imageMessage: { mimetype: 'image/jpeg' } }),
      MessageContent.Image({
        maybeCaption: Option.none(),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('an image keeps the size its sender recorded', () => {
    expectContent(
      storedWith({ imageMessage: { width: 1600, height: 1200 } }),
      MessageContent.Image({
        maybeCaption: Option.none(),
        maybeSize: Option.some({ width: 1600, height: 1200 }),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('an image with a zero dimension has no size', () => {
    expectContent(
      storedWith({ imageMessage: { width: 1600, height: 0 } }),
      MessageContent.Image({
        maybeCaption: Option.none(),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('a video with a caption is not a GIF, and keeps its size and length', () => {
    expectContent(
      storedWith({
        videoMessage: {
          caption: 'clip',
          seconds: 12,
          width: 720,
          height: 1280,
        },
      }),
      MessageContent.Video({
        maybeCaption: Option.some('clip'),
        isGif: false,
        isVideoNote: false,
        maybeSize: Option.some({ width: 720, height: 1280 }),
        maybeSeconds: Option.some(12),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('a video played back as a GIF', () => {
    expectContent(
      storedWith({ videoMessage: { gifPlayback: true } }),
      MessageContent.Video({
        maybeCaption: Option.none(),
        isGif: true,
        isVideoNote: false,
        maybeSize: Option.none(),
        maybeSeconds: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('a video note is a Video note without a caption', () => {
    expectContent(
      storedWith({
        ptvMessage: { caption: 'ignored', seconds: 8, width: 480, height: 480 },
      }),
      MessageContent.Video({
        maybeCaption: Option.none(),
        isGif: false,
        isVideoNote: true,
        maybeSize: Option.some({ width: 480, height: 480 }),
        maybeSeconds: Option.some(8),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('a photo, a video and a video note carry the inline thumbnail as a data URL', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    const thumbnailOf = (message: Proto.Message) =>
      Option.flatMap(contentOf(storedWith(message)), content =>
        MessageContent.matchOrElse<Option.Option<string>>(
          content,
          {
            Image: ({ maybeThumbnail }) => maybeThumbnail,
            Video: ({ maybeThumbnail }) => maybeThumbnail,
          },
          () => Option.none(),
        ),
      )

    const expected = Option.some('data:image/jpeg;base64,/9j/4A==')

    expect(thumbnailOf({ imageMessage: { jpegThumbnail: jpeg } })).toEqual(
      expected,
    )
    expect(thumbnailOf({ videoMessage: { jpegThumbnail: jpeg } })).toEqual(
      expected,
    )
    expect(thumbnailOf({ ptvMessage: { jpegThumbnail: jpeg } })).toEqual(
      expected,
    )
  })

  test('an empty thumbnail is no thumbnail', () => {
    expectContent(
      storedWith({ imageMessage: { jpegThumbnail: new Uint8Array() } }),
      MessageContent.Image({
        maybeCaption: Option.none(),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('a voice note with its length', () => {
    expectContent(
      storedWith({ audioMessage: { ptt: true, seconds: 14 } }),
      MessageContent.Audio({
        isVoiceNote: true,
        maybeSeconds: Option.some(14),
        waveform: [],
      }),
    )
  })

  test('a voice note keeps its waveform', () => {
    expectContent(
      storedWith({
        audioMessage: {
          ptt: true,
          seconds: 3,
          waveform: new Uint8Array([0, 50, 100]),
        },
      }),
      MessageContent.Audio({
        isVoiceNote: true,
        maybeSeconds: Option.some(3),
        waveform: [0, 50, 100],
      }),
    )
  })

  test('an audio file without length or ptt flag', () => {
    expectContent(
      storedWith({ audioMessage: { mimetype: 'audio/mpeg' } }),
      MessageContent.Audio({
        isVoiceNote: false,
        maybeSeconds: Option.none(),
        waveform: [],
      }),
    )
  })

  test('a document with a file name', () => {
    expectContent(
      storedWith({ documentMessage: { fileName: 'plan.pdf' } }),
      MessageContent.Document({ maybeFileName: Option.some('plan.pdf') }),
    )
  })

  test('a document without a file name', () => {
    expectContent(
      storedWith({ documentMessage: { mimetype: 'application/pdf' } }),
      MessageContent.Document({ maybeFileName: Option.none() }),
    )
  })

  test('a sticker', () => {
    expectContent(
      storedWith({ stickerMessage: { isAnimated: true } }),
      MessageContent.Sticker(),
    )
  })
})

describe('fromStored: reactions', () => {
  const target = messageKey('TARGET', { fromMe: true })

  test('a reaction names the message it is on', () => {
    expectContent(
      storedWith({
        reactionMessage: {
          key: {
            remoteJid: target.remoteJid,
            fromMe: true,
            id: 'TARGET',
          },
          text: '👍',
        },
      }),
      MessageContent.Reaction({ emoji: '👍', targetKey: target }),
    )
  })

  test('a reaction in a group keeps the participant of its target', () => {
    expectContent(
      storedWith({
        reactionMessage: {
          key: {
            remoteJid: GROUP,
            fromMe: false,
            id: 'TARGET',
            participant: MEMBER,
          },
          text: '❤️',
        },
      }),
      MessageContent.Reaction({
        emoji: '❤️',
        targetKey: messageKey('TARGET', {
          remoteJid: GROUP,
          participant: MEMBER,
        }),
      }),
    )
  })

  test('an empty reaction removes it and is still a Reaction', () => {
    expectContent(
      storedWith({
        reactionMessage: {
          key: { remoteJid: PERSON, fromMe: false, id: 'TARGET' },
          text: '',
        },
      }),
      MessageContent.Reaction({
        emoji: '',
        targetKey: messageKey('TARGET'),
      }),
    )
  })

  test('a reaction without text is a removed reaction', () => {
    expectContent(
      storedWith({
        reactionMessage: {
          key: { remoteJid: PERSON, fromMe: false, id: 'TARGET' },
        },
      }),
      MessageContent.Reaction({
        emoji: '',
        targetKey: messageKey('TARGET'),
      }),
    )
  })

  test('what the target key leaves out comes from the message itself', () => {
    expectContent(
      storedWith(
        { reactionMessage: { key: { fromMe: true }, text: '🔥' } },
        { key: messageKey('OWN', { remoteJid: GROUP }) },
      ),
      MessageContent.Reaction({
        emoji: '🔥',
        targetKey: messageKey('OWN', { remoteJid: GROUP, fromMe: true }),
      }),
    )
  })

  test('a reaction without a key points at nothing but the message itself', () => {
    expectContent(
      storedWith(
        { reactionMessage: { text: '😂' } },
        { key: messageKey('OWN', { fromMe: true }) },
      ),
      MessageContent.Reaction({
        emoji: '😂',
        targetKey: messageKey('OWN'),
      }),
    )
  })
})

describe('fromStored: protocol messages', () => {
  test('a revoke is Deleted', () => {
    expectContent(
      storedWith({
        protocolMessage: {
          type: Proto.ProtocolMessageType.REVOKE,
          key: { remoteJid: PERSON, fromMe: false, id: 'GONE' },
        },
      }),
      MessageContent.Deleted(),
    )
  })

  test('a revoke seen through a wrapper is Deleted', () => {
    expectContent(
      storedWith({
        ephemeralMessage: {
          message: {
            protocolMessage: { type: Proto.ProtocolMessageType.REVOKE },
          },
        },
      }),
      MessageContent.Deleted(),
    )
  })

  test.each([
    ['an ephemeral setting', Proto.ProtocolMessageType.EPHEMERAL_SETTING],
    ['an edit', Proto.ProtocolMessageType.MESSAGE_EDIT],
    [
      'a history sync notification',
      Proto.ProtocolMessageType.HISTORY_SYNC_NOTIFICATION,
    ],
  ])('%s is an Unsupported protocol message', (_name, type) => {
    expectContent(
      storedWith({ protocolMessage: { type } }),
      MessageContent.Unsupported({ kind: 'protocolMessage' }),
    )
  })

  test('a protocol message without a type is not a revoke', () => {
    expectContent(
      storedWith({ protocolMessage: { ephemeralExpiration: 60 } }),
      MessageContent.Unsupported({ kind: 'protocolMessage' }),
    )
  })
})

describe('fromStored: wrappers', () => {
  test('an ephemeral message is read through', () => {
    expectContent(
      storedWith({ ephemeralMessage: { message: { conversation: 'hi' } } }),
      MessageContent.Text({ text: 'hi' }),
    )
  })

  test('a view-once image is an Image', () => {
    expectContent(
      storedWith({
        viewOnceMessageV2: {
          message: { imageMessage: { caption: 'once' } },
        },
      }),
      MessageContent.Image({
        maybeCaption: Option.some('once'),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('the HD copy a phone sends after a photo is another version of it', () => {
    const hdCopy = {
      associationType: Proto.MessageAssociationType.HD_IMAGE_DUAL_UPLOAD,
      parentMessageKey: messageKey('PHOTO'),
    }

    expectContent(
      storedWith({
        associatedChildMessage: {
          message: {
            imageMessage: { mimetype: 'image/jpeg', width: 4000, height: 3000 },
            messageContextInfo: { messageAssociation: hdCopy },
          },
        },
      }),
      MessageContent.AlternateVersion(),
    )
    expectContent(
      storedWith({
        messageContextInfo: { messageAssociation: hdCopy },
        associatedChildMessage: { message: { imageMessage: {} } },
      }),
      MessageContent.AlternateVersion(),
    )
  })

  test('the video of a motion photo, and the HD copy of a video, are other versions too', () => {
    for (const associationType of [
      Proto.MessageAssociationType.MOTION_PHOTO,
      Proto.MessageAssociationType.HD_VIDEO_DUAL_UPLOAD,
      Proto.MessageAssociationType.HEVC_VIDEO_DUAL_UPLOAD,
    ]) {
      expectContent(
        storedWith({
          associatedChildMessage: {
            message: {
              videoMessage: {},
              messageContextInfo: { messageAssociation: { associationType } },
            },
          },
        }),
        MessageContent.AlternateVersion(),
      )
    }
  })

  test('an item of an album is a photo of its own', () => {
    expectContent(
      storedWith({
        imageMessage: { mimetype: 'image/jpeg' },
        messageContextInfo: {
          messageAssociation: {
            associationType: Proto.MessageAssociationType.MEDIA_ALBUM,
            parentMessageKey: messageKey('ALBUM'),
          },
        },
      }),
      MessageContent.Image({
        maybeCaption: Option.none(),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('a document with a caption is read through its wrapper', () => {
    expectContent(
      storedWith({
        documentWithCaptionMessage: {
          message: { documentMessage: { fileName: 'a.pdf' } },
        },
      }),
      MessageContent.Document({ maybeFileName: Option.some('a.pdf') }),
    )
  })

  test('a device-sent message is read through', () => {
    expectContent(
      storedWith({
        deviceSentMessage: {
          destinationJid: PERSON,
          message: { conversation: 'from my phone' },
        },
      }),
      MessageContent.Text({ text: 'from my phone' }),
    )
  })

  test('wrappers nest', () => {
    expectContent(
      storedWith({
        ephemeralMessage: {
          message: {
            viewOnceMessage: { message: { conversation: 'deep' } },
          },
        },
      }),
      MessageContent.Text({ text: 'deep' }),
    )
  })

  test('a wrapper with nothing inside is Unsupported under its own name', () => {
    expectContent(
      storedWith({ ephemeralMessage: {} }),
      MessageContent.Unsupported({ kind: 'ephemeralMessage' }),
    )
  })
})

describe('fromStored: what is not a plain message', () => {
  test('a message with no content field is empty', () => {
    expectContent(storedWith({}), MessageContent.Unsupported({ kind: 'empty' }))
  })

  test('a message that only carries a context is empty', () => {
    expectContent(
      storedWith({ messageContextInfo: {} }),
      MessageContent.Unsupported({ kind: 'empty' }),
    )
  })

  test('empty bytes are an empty message', () => {
    expectContent(
      stored({ message: new Uint8Array() }),
      MessageContent.Unsupported({ kind: 'empty' }),
    )
  })

  test('bytes that are not a protobuf message are undecodable', () => {
    expectContent(
      stored({ message: Uint8Array.of(0xff, 0xff, 0xff, 0xff) }),
      MessageContent.Unsupported({ kind: 'undecodable' }),
    )
  })

  test('a truncated message is undecodable', () => {
    const bytes = Proto.Message.encode({ conversation: 'a longer text' })

    expectContent(
      stored({ message: bytes.slice(0, bytes.length - 4) }),
      MessageContent.Unsupported({ kind: 'undecodable' }),
    )
  })

  test('a stub without a message is a System row with its parameters', () => {
    expectContent(
      stored({
        stubType: 27,
        stubParameters: ['5491187654321@s.whatsapp.net'],
      }),
      MessageContent.System({
        stubType: 27,
        parameters: ['5491187654321@s.whatsapp.net'],
      }),
    )
  })

  test('a stub without parameters has none', () => {
    expectContent(
      stored({ stubType: 2 }),
      MessageContent.System({ stubType: 2, parameters: [] }),
    )
  })

  test('a message wins over a stub', () => {
    expectContent(
      storedWith({ conversation: 'hi' }, { stubType: 27 }),
      MessageContent.Text({ text: 'hi' }),
    )
  })

  test('neither a message nor a stub is empty', () => {
    expectContent(stored(), MessageContent.Unsupported({ kind: 'empty' }))
  })
})

const everyContent: ReadonlyArray<MessageContent> = [
  MessageContent.Text({ text: 'hi' }),
  MessageContent.Image({
    maybeCaption: Option.none(),
    maybeSize: Option.none(),
    maybeThumbnail: Option.none(),
  }),
  MessageContent.Video({
    maybeCaption: Option.none(),
    isGif: false,
    isVideoNote: false,
    maybeSize: Option.none(),
    maybeSeconds: Option.none(),
    maybeThumbnail: Option.none(),
  }),
  MessageContent.Audio({
    isVoiceNote: false,
    maybeSeconds: Option.none(),
    waveform: [],
  }),
  MessageContent.Document({ maybeFileName: Option.none() }),
  MessageContent.Sticker(),
  MessageContent.Reaction({ emoji: '👍', targetKey: messageKey('T') }),
  MessageContent.AlternateVersion(),
  MessageContent.Deleted(),
  MessageContent.System({ stubType: 27, parameters: [] }),
  MessageContent.Unsupported({ kind: 'protocolMessage' }),
  MessageContent.Unsupported({ kind: 'undecodable' }),
]

describe('isBubble', () => {
  test('a reaction, another version of a message and uninterpreted protocol traffic are not rows of the thread', () => {
    expect(
      everyContent.map(content => [content._tag, isBubble(content)]),
    ).toEqual([
      ['Text', true],
      ['Image', true],
      ['Video', true],
      ['Audio', true],
      ['Document', true],
      ['Sticker', true],
      ['Reaction', false],
      ['AlternateVersion', false],
      ['Deleted', true],
      ['System', true],
      ['Unsupported', false],
      ['Unsupported', true],
    ])
  })
})

describe('previewText', () => {
  test('text is the text itself', () => {
    expect(previewText(MessageContent.Text({ text: ' hola\nque tal ' }))).toBe(
      ' hola\nque tal ',
    )
  })

  test('an image', () => {
    expect(
      previewText(
        MessageContent.Image({
          maybeCaption: Option.none(),
          maybeSize: Option.none(),
          maybeThumbnail: Option.none(),
        }),
      ),
    ).toBe('Photo')
    expect(
      previewText(
        MessageContent.Image({
          maybeCaption: Option.some('sunset'),
          maybeSize: Option.none(),
          maybeThumbnail: Option.none(),
        }),
      ),
    ).toBe('Photo · sunset')
  })

  test('an empty caption reads as no caption', () => {
    expect(
      previewText(
        MessageContent.Image({
          maybeCaption: Option.some(''),
          maybeSize: Option.none(),
          maybeThumbnail: Option.none(),
        }),
      ),
    ).toBe('Photo')
  })

  const video = (maybeCaption: Option.Option<string>, isGif: boolean) =>
    MessageContent.Video({
      maybeCaption,
      isGif,
      isVideoNote: false,
      maybeSize: Option.none(),
      maybeSeconds: Option.none(),
      maybeThumbnail: Option.none(),
    })

  test('a video, with and without a caption', () => {
    expect(previewText(video(Option.none(), false))).toBe('Video')
    expect(previewText(video(Option.some('clip'), false))).toBe('Video · clip')
  })

  test('a GIF, with and without a caption', () => {
    expect(previewText(video(Option.none(), true))).toBe('GIF')
    expect(previewText(video(Option.some('lol'), true))).toBe('GIF · lol')
  })

  test('a video note', () => {
    expect(
      previewText(
        MessageContent.Video({
          maybeCaption: Option.none(),
          isGif: false,
          isVideoNote: true,
          maybeSize: Option.none(),
          maybeSeconds: Option.some(8),
          maybeThumbnail: Option.none(),
        }),
      ),
    ).toBe('Video message')
  })

  test('a voice note and an audio file', () => {
    expect(
      previewText(
        MessageContent.Audio({
          isVoiceNote: true,
          maybeSeconds: Option.some(9),
          waveform: [],
        }),
      ),
    ).toBe('Voice message')
    expect(
      previewText(
        MessageContent.Audio({
          isVoiceNote: false,
          maybeSeconds: Option.none(),
          waveform: [],
        }),
      ),
    ).toBe('Audio')
  })

  test('a document, with and without a file name', () => {
    expect(
      previewText(MessageContent.Document({ maybeFileName: Option.none() })),
    ).toBe('Document')
    expect(
      previewText(
        MessageContent.Document({ maybeFileName: Option.some('plan.pdf') }),
      ),
    ).toBe('Document · plan.pdf')
    expect(
      previewText(MessageContent.Document({ maybeFileName: Option.some('') })),
    ).toBe('Document')
  })

  test('a sticker', () => {
    expect(previewText(MessageContent.Sticker())).toBe('Sticker')
  })

  test('a reaction, and a removed one', () => {
    expect(
      previewText(
        MessageContent.Reaction({ emoji: '👍', targetKey: messageKey('T') }),
      ),
    ).toBe('Reacted 👍')
    expect(
      previewText(
        MessageContent.Reaction({ emoji: '', targetKey: messageKey('T') }),
      ),
    ).toBe('Removed a reaction')
  })

  test('a deleted message', () => {
    expect(previewText(MessageContent.Deleted())).toBe(
      'This message was deleted',
    )
  })

  test('a system message', () => {
    expect(
      previewText(MessageContent.System({ stubType: 27, parameters: ['x'] })),
    ).toBe('System message')
  })

  test('an unsupported message', () => {
    expect(
      previewText(MessageContent.Unsupported({ kind: 'locationMessage' })),
    ).toBe('Unsupported message')
  })
})

describe('withoutThumbnail', () => {
  test('drops the thumbnail of a photo and a video, and leaves anything else alone', () => {
    const thumbnail = Option.some('data:image/jpeg;base64,/9j/4A==')
    const photo = MessageContent.Image({
      maybeCaption: Option.some('sunset'),
      maybeSize: Option.some({ width: 4, height: 3 }),
      maybeThumbnail: thumbnail,
    })
    const clip = MessageContent.Video({
      maybeCaption: Option.none(),
      isGif: false,
      isVideoNote: true,
      maybeSize: Option.none(),
      maybeSeconds: Option.some(8),
      maybeThumbnail: thumbnail,
    })
    const text = MessageContent.Text({ text: 'hi' })

    expect(withoutThumbnail(photo)).toEqual(
      MessageContent.Image({
        maybeCaption: Option.some('sunset'),
        maybeSize: Option.some({ width: 4, height: 3 }),
        maybeThumbnail: Option.none(),
      }),
    )
    expect(withoutThumbnail(clip)).toEqual(
      MessageContent.Video({
        maybeCaption: Option.none(),
        isGif: false,
        isVideoNote: true,
        maybeSize: Option.none(),
        maybeSeconds: Option.some(8),
        maybeThumbnail: Option.none(),
      }),
    )
    expect(withoutThumbnail(text)).toBe(text)
  })
})

describe('sameKey', () => {
  const base = messageKey('A')

  test('the same id, chat and direction', () => {
    expect(sameKey(base, messageKey('A'))).toBe(true)
  })

  test('a different id', () => {
    expect(sameKey(base, messageKey('B'))).toBe(false)
  })

  test('a different chat', () => {
    expect(sameKey(base, messageKey('A', { remoteJid: GROUP }))).toBe(false)
  })

  test('a different direction', () => {
    expect(sameKey(base, messageKey('A', { fromMe: true }))).toBe(false)
  })

  test('the participant does not tell messages apart', () => {
    expect(sameKey(base, messageKey('A', { participant: MEMBER }))).toBe(true)
  })
})

describe('idOf', () => {
  test('tells my messages from theirs with the same id', () => {
    expect(idOf(messageKey('X'))).toBe('them-X')
    expect(idOf(messageKey('X', { fromMe: true }))).toBe('me-X')
  })
})

describe('showsMedia and downloadsOnRequest', () => {
  const video = (isGif: boolean) =>
    MessageContent.Video({
      maybeCaption: Option.none(),
      isGif,
      isVideoNote: false,
      maybeSize: Option.none(),
      maybeSeconds: Option.none(),
      maybeThumbnail: Option.none(),
    })
  const contents = [
    MessageContent.Image({
      maybeCaption: Option.none(),
      maybeSize: Option.none(),
      maybeThumbnail: Option.none(),
    }),
    MessageContent.Sticker(),
    MessageContent.Audio({
      isVoiceNote: true,
      maybeSeconds: Option.none(),
      waveform: [],
    }),
    video(true),
    video(false),
    MessageContent.Document({ maybeFileName: Option.none() }),
    MessageContent.Text({ text: 'hi' }),
  ]

  test('photos, stickers, audio, GIFs and videos are downloaded to be shown; nothing else is', () => {
    expect(contents.map(showsMedia)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
    ])
  })

  test('only a video waits for the reader to ask for it', () => {
    expect(contents.map(downloadsOnRequest)).toEqual([
      false,
      false,
      false,
      false,
      true,
      false,
      false,
    ])
  })
})

describe('stored content written before the media fields', () => {
  const codec = Schema.fromJsonString(Schema.toCodecJson(MessageContent))

  test('an image reads without a size', () => {
    expect(
      Schema.decodeSync(codec)(
        JSON.stringify({ _tag: 'Image', maybeCaption: { _tag: 'None' } }),
      ),
    ).toEqual(
      MessageContent.Image({
        maybeCaption: Option.none(),
        maybeSize: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('audio reads without a waveform', () => {
    expect(
      Schema.decodeSync(codec)(
        JSON.stringify({
          _tag: 'Audio',
          isVoiceNote: true,
          maybeSeconds: { _tag: 'Some', value: 4 },
        }),
      ),
    ).toEqual(
      MessageContent.Audio({
        isVoiceNote: true,
        maybeSeconds: Option.some(4),
        waveform: [],
      }),
    )
  })

  test('a video reads without a size or a length', () => {
    expect(
      Schema.decodeSync(codec)(
        JSON.stringify({
          _tag: 'Video',
          maybeCaption: { _tag: 'None' },
          isGif: true,
        }),
      ),
    ).toEqual(
      MessageContent.Video({
        maybeCaption: Option.none(),
        isGif: true,
        isVideoNote: false,
        maybeSize: Option.none(),
        maybeSeconds: Option.none(),
        maybeThumbnail: Option.none(),
      }),
    )
  })

  test('the fields round-trip once written', () => {
    const image = MessageContent.Image({
      maybeCaption: Option.some('venue'),
      maybeSize: Option.some({ width: 4, height: 3 }),
      maybeThumbnail: Option.none(),
    })

    expect(Schema.decodeSync(codec)(Schema.encodeSync(codec)(image))).toEqual(
      image,
    )
  })
})
