import { Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { type ChatJid, decode } from './chatJid'
import { type ChatMessage, MessageContent } from './chatMessage'
import { YOU, build, isEligible, textOf, trim } from './classificationInput'

const ANN: ChatJid = Option.getOrThrow(decode('5491112345678@s.whatsapp.net'))
const GROUP: ChatJid = Option.getOrThrow(decode('1234-5678@g.us'))
const CHANNEL: ChatJid = Option.getOrThrow(decode('1234@newsletter'))

const messageOf = (
  id: string,
  content: MessageContent,
  patch: Partial<ChatMessage> = {},
): ChatMessage => ({
  key: { remoteJid: ANN, fromMe: false, id },
  chatJid: ANN,
  timestamp: 1_700_000_000 + Number(id),
  isFromMe: false,
  maybeSender: Option.some(ANN),
  maybePushName: Option.some('Ann'),
  status: 'Read',
  content,
  ...patch,
})

const text = (id: string, value: string, patch: Partial<ChatMessage> = {}) =>
  messageOf(id, MessageContent.Text({ text: value }), patch)

describe('textOf', () => {
  it('reads text, captions and file names, trimmed, and nothing else', () => {
    expect(textOf(MessageContent.Text({ text: '  hola  ' }))).toEqual(
      Option.some('hola'),
    )
    expect(
      textOf(
        MessageContent.Image({
          maybeCaption: Option.some('la factura'),
          maybeSize: Option.none(),
          maybeThumbnail: Option.none(),
        }),
      ),
    ).toEqual(Option.some('la factura'))
    expect(
      textOf(MessageContent.Document({ maybeFileName: Option.some('a.pdf') })),
    ).toEqual(Option.some('a.pdf'))
    expect(textOf(MessageContent.Text({ text: '   ' }))).toEqual(Option.none())
    expect(textOf(MessageContent.Sticker())).toEqual(Option.none())
    expect(
      textOf(
        MessageContent.Audio({
          isVoiceNote: true,
          maybeSeconds: Option.none(),
          waveform: [],
        }),
      ),
    ).toEqual(Option.none())
  })
})

describe('isEligible', () => {
  it('takes incoming text in person and group chats', () => {
    expect(isEligible(text('1', 'hola'))).toBe(true)
    expect(
      isEligible(
        text('2', 'hola', {
          chatJid: GROUP,
          key: { remoteJid: GROUP, fromMe: false, id: '2' },
        }),
      ),
    ).toBe(true)
  })

  it('leaves out my own messages, channels and messages without text', () => {
    expect(
      isEligible(
        text('3', 'hola', {
          isFromMe: true,
          key: { remoteJid: ANN, fromMe: true, id: '3' },
        }),
      ),
    ).toBe(false)
    expect(
      isEligible(
        text('4', 'hola', {
          chatJid: CHANNEL,
          key: { remoteJid: CHANNEL, fromMe: false, id: '4' },
        }),
      ),
    ).toBe(false)
    expect(isEligible(messageOf('5', MessageContent.Sticker()))).toBe(false)
  })
})

describe('build', () => {
  const name = (message: ChatMessage) =>
    Option.getOrElse(message.maybePushName, () => '?')

  it('puts the earlier bubbles with text first and the message last, my side as You', () => {
    const input = build(
      { name: 'Ann', kind: 'Person' },
      [
        text('1', 'Pudiste ver lo del presupuesto?'),
        messageOf('2', MessageContent.Sticker()),
        text('3', 'Sí, mañana', {
          isFromMe: true,
          key: { remoteJid: ANN, fromMe: true, id: '3' },
        }),
        text('4', 'ok dale'),
      ],
      text('4', 'ok dale'),
      name,
    )
    expect(input).toEqual(
      Option.some({
        chat: { name: 'Ann', kind: 'Person' },
        earlier: [
          { from: 'Ann', text: 'Pudiste ver lo del presupuesto?' },
          { from: YOU, text: 'Sí, mañana' },
        ],
        message: {
          from: 'Ann',
          text: 'ok dale',
          sentAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}/),
        },
      }),
    )
  })

  it('is None for a message without text', () => {
    expect(
      build(
        { name: 'Ann', kind: 'Person' },
        [],
        messageOf('9', MessageContent.Sticker()),
        name,
      ),
    ).toEqual(Option.none())
  })
})

describe('trim', () => {
  const input = {
    chat: { name: 'Ann', kind: 'Person' as const },
    earlier: [
      { from: 'Ann', text: 'one' },
      { from: 'You', text: 'two' },
      { from: 'Ann', text: 'three' },
    ],
    message: { from: 'Ann', text: 'last', sentAt: '2026-11-03 09:14' },
  }
  const chars = (value: string) => value.length

  it('drops the oldest lines until the input fits', () => {
    expect(trim(input, chars, 1000)).toEqual(input)
    expect(trim(input, chars, 18).earlier).toEqual([
      { from: 'Ann', text: 'three' },
    ])
  })

  it('never cuts the message itself', () => {
    expect(trim(input, chars, 1).earlier).toEqual([])
    expect(trim(input, chars, 1).message).toEqual(input.message)
  })
})
