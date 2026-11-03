import { describe, expect, it } from 'vitest'

import { YOU } from './classificationInput'
import {
  CHAT_NAME,
  CONTACT,
  empty,
  hasText,
  parseContext,
  toInput,
} from './classifierSample'

describe('empty and hasText', () => {
  it('starts with nothing to judge', () => {
    expect(empty()).toEqual({ text: '', context: '' })
    expect(hasText(empty())).toBe(false)
  })

  it('treats a message of whitespace as no text', () => {
    expect(hasText({ text: '  \n\t ', context: 'Ann: hola' })).toBe(false)
  })

  it('has text when the message has any character beyond whitespace', () => {
    expect(hasText({ text: ' hola ', context: '' })).toBe(true)
  })
})

describe('parseContext', () => {
  it('is empty for an empty context', () => {
    expect(parseContext('')).toEqual([])
  })

  it('skips blank lines and keeps the order of the others', () => {
    expect(parseContext('Ann: uno\n\n   \nBea: dos\n')).toEqual([
      { from: 'Ann', text: 'uno' },
      { from: 'Bea', text: 'dos' },
    ])
  })

  it('reads a line as `from: text`, trimming both sides', () => {
    expect(
      parseContext('  Ann  :   Pudiste ver lo del presupuesto?  '),
    ).toEqual([{ from: 'Ann', text: 'Pudiste ver lo del presupuesto?' }])
  })

  it('gives a line without a colon to the contact', () => {
    expect(parseContext('  hola, ¿cómo estás?  ')).toEqual([
      { from: CONTACT, text: 'hola, ¿cómo estás?' },
    ])
  })

  it('gives a line the contact when the sender is missing or the text after the colon is empty', () => {
    expect(parseContext(': sin remitente')).toEqual([
      { from: CONTACT, text: ': sin remitente' },
    ])
    expect(parseContext('Ann:')).toEqual([{ from: CONTACT, text: 'Ann:' }])
    expect(parseContext('Ann:   ')).toEqual([{ from: CONTACT, text: 'Ann:' }])
  })

  it('marks the person as You for You:, yo: and me: in any case', () => {
    expect(
      parseContext('You: uno\nyo: dos\nme: tres\nYO: cuatro\n  Me : cinco'),
    ).toEqual([
      { from: YOU, text: 'uno' },
      { from: YOU, text: 'dos' },
      { from: YOU, text: 'tres' },
      { from: YOU, text: 'cuatro' },
      { from: YOU, text: 'cinco' },
    ])
  })

  it('does not take a name that merely contains an alias for the person', () => {
    expect(parseContext('Yolanda: hola')).toEqual([
      { from: 'Yolanda', text: 'hola' },
    ])
  })

  it('splits at the first colon only, so a colon in the text stays in the text', () => {
    expect(parseContext('Ann: nos vemos a las 10:30')).toEqual([
      { from: 'Ann', text: 'nos vemos a las 10:30' },
    ])
  })

  it('gives the contact a line whose colon is not after a name: a URL, a time, a long sentence', () => {
    expect(parseContext('https://x')).toEqual([
      { from: CONTACT, text: 'https://x' },
    ])
    expect(parseContext('Nos vemos a las 10:30')).toEqual([
      { from: CONTACT, text: 'Nos vemos a las 10:30' },
    ])
    expect(parseContext('10:30 está bien')).toEqual([
      { from: CONTACT, text: '10:30 está bien' },
    ])
    expect(parseContext('Lucía Pérez: dale')).toEqual([
      { from: 'Lucía Pérez', text: 'dale' },
    ])
  })
})

describe('toInput', () => {
  it('names the sample chat as a person chat and the message as the contact`s', () => {
    expect(toInput({ text: 'hola', context: '' }, '2026-11-03 10:00')).toEqual({
      chat: { name: CHAT_NAME, kind: 'Person' },
      earlier: [],
      message: { from: CONTACT, text: 'hola', sentAt: '2026-11-03 10:00' },
    })
  })

  it('trims the message, parses the context and passes sentAt through as given', () => {
    expect(
      toInput(
        { text: '  ok dale  \n', context: 'Ann: presupuesto?\nYou: mañana' },
        'ayer 18:05',
      ),
    ).toEqual({
      chat: { name: 'Sample chat', kind: 'Person' },
      earlier: [
        { from: 'Ann', text: 'presupuesto?' },
        { from: YOU, text: 'mañana' },
      ],
      message: { from: 'Contact', text: 'ok dale', sentAt: 'ayer 18:05' },
    })
  })
})
