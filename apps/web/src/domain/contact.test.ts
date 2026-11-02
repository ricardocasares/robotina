import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { AppState } from '@robotina/whatsapp'
import type { HistorySync } from '@robotina/whatsapp'

import { type ChatJid, decode } from './chatJid'
import {
  type Contact,
  displayName,
  fromAction,
  fromHistory,
  fromJid,
  merge,
  withPushName,
} from './contact'
import { fromInput } from './phoneNumber'

const jid = (raw: string): ChatJid => Option.getOrThrow(decode(raw))

const ALICE_PN = '5491112345678@s.whatsapp.net'
const ALICE_LID = '98765432109876@lid'

const phoneNumber = (digits: string) => Option.getOrThrow(fromInput(digits))

const contact = (overrides: Partial<Contact> = {}): Contact => ({
  jid: jid(ALICE_PN),
  maybeLid: Option.none(),
  maybePhoneNumber: Option.some(phoneNumber('5491112345678')),
  maybeSavedName: Option.none(),
  maybePushName: Option.none(),
  maybeVerifiedName: Option.none(),
  ...overrides,
})

const contactAction = (
  fields: Partial<Omit<AppState.Action & { _tag: 'Contact' }, '_tag'>> & {
    readonly jid: string
  },
) =>
  AppState.Action.Contact({
    name: undefined,
    firstName: undefined,
    username: undefined,
    lid: undefined,
    pn: undefined,
    ...fields,
  })

describe('displayName', () => {
  test('prefers the saved name over every other name', () => {
    expect(
      displayName(
        contact({
          maybeSavedName: Option.some('Ali (saved)'),
          maybePushName: Option.some('Alice'),
          maybeVerifiedName: Option.some('Alice Inc.'),
        }),
      ),
    ).toBe('Ali (saved)')
  })

  test('falls back to the push name', () => {
    expect(
      displayName(
        contact({
          maybePushName: Option.some('Alice'),
          maybeVerifiedName: Option.some('Alice Inc.'),
        }),
      ),
    ).toBe('Alice')
  })

  test('falls back to the verified name', () => {
    expect(
      displayName(contact({ maybeVerifiedName: Option.some('Alice Inc.') })),
    ).toBe('Alice Inc.')
  })

  test('falls back to the formatted phone number', () => {
    expect(displayName(contact())).toBe('+5491112345678')
  })

  test('falls back to the user part of the JID without a number', () => {
    expect(
      displayName(
        contact({ jid: jid(ALICE_LID), maybePhoneNumber: Option.none() }),
      ),
    ).toBe('98765432109876')
  })
})

describe('fromJid', () => {
  test('knows the number of a phone-number JID and nothing else', () => {
    expect(fromJid(jid(ALICE_PN))).toStrictEqual(contact())
  })

  test('knows the LID of a LID JID', () => {
    expect(fromJid(jid(ALICE_LID))).toStrictEqual(
      contact({
        jid: jid(ALICE_LID),
        maybeLid: Option.some(jid(ALICE_LID)),
        maybePhoneNumber: Option.none(),
      }),
    )
  })
})

describe('fromHistory', () => {
  const historyContact = (
    fields: Partial<HistorySync.HistoryContact> & { readonly id: string },
  ): HistorySync.HistoryContact => fields

  test('is none when the id is not a ChatJid', () => {
    expect(fromHistory(historyContact({ id: 'nobody' }))).toStrictEqual(
      Option.none(),
    )
  })

  test('maps the names: name is saved, notify is the push name', () => {
    expect(
      fromHistory(
        historyContact({
          id: ALICE_PN,
          name: 'Ali (saved)',
          notify: 'Alice',
          verifiedName: 'Alice Inc.',
        }),
      ),
    ).toStrictEqual(
      Option.some(
        contact({
          maybeSavedName: Option.some('Ali (saved)'),
          maybePushName: Option.some('Alice'),
          maybeVerifiedName: Option.some('Alice Inc.'),
        }),
      ),
    )
  })

  test('has no names the chunk does not give', () => {
    expect(fromHistory(historyContact({ id: ALICE_PN }))).toStrictEqual(
      Option.some(contact()),
    )
  })

  test('treats an empty name as absent', () => {
    expect(
      fromHistory(historyContact({ id: ALICE_PN, name: '', notify: 'Alice' })),
    ).toStrictEqual(
      Option.some(contact({ maybePushName: Option.some('Alice') })),
    )
  })

  test('keeps the decoded lid of a phone-number contact', () => {
    expect(
      fromHistory(historyContact({ id: ALICE_PN, lid: ALICE_LID })),
    ).toStrictEqual(
      Option.some(contact({ maybeLid: Option.some(jid(ALICE_LID)) })),
    )
  })

  test('normalises the device out of the id', () => {
    expect(
      fromHistory(historyContact({ id: '5491112345678:7@s.whatsapp.net' })),
    ).toStrictEqual(Option.some(contact()))
  })

  test('files a LID contact under its phone-number JID when that is known', () => {
    expect(
      fromHistory(
        historyContact({
          id: ALICE_LID,
          phoneNumber: ALICE_PN,
          notify: 'Alice',
        }),
      ),
    ).toStrictEqual(
      Option.some(
        contact({
          maybeLid: Option.some(jid(ALICE_LID)),
          maybePushName: Option.some('Alice'),
        }),
      ),
    )
  })

  test('keeps a LID contact under the LID without a phone number', () => {
    expect(
      fromHistory(historyContact({ id: ALICE_LID, notify: 'Alice' })),
    ).toStrictEqual(
      Option.some(
        contact({
          jid: jid(ALICE_LID),
          maybeLid: Option.some(jid(ALICE_LID)),
          maybePhoneNumber: Option.none(),
          maybePushName: Option.some('Alice'),
        }),
      ),
    )
  })

  test('ignores a phone number that is not a ChatJid', () => {
    expect(
      fromHistory(historyContact({ id: ALICE_LID, phoneNumber: 'garbage' })),
    ).toStrictEqual(
      Option.some(
        contact({
          jid: jid(ALICE_LID),
          maybeLid: Option.some(jid(ALICE_LID)),
          maybePhoneNumber: Option.none(),
        }),
      ),
    )
  })
})

describe('fromAction', () => {
  test('is none when the jid is not a ChatJid', () => {
    expect(fromAction(contactAction({ jid: 'nobody' }))).toStrictEqual(
      Option.none(),
    )
  })

  test('uses the name as the saved name', () => {
    expect(
      fromAction(
        contactAction({ jid: ALICE_PN, name: 'Ali Smith', firstName: 'Ali' }),
      ),
    ).toStrictEqual(
      Option.some(contact({ maybeSavedName: Option.some('Ali Smith') })),
    )
  })

  test('uses the first name when there is no name', () => {
    expect(
      fromAction(contactAction({ jid: ALICE_PN, firstName: 'Ali' })),
    ).toStrictEqual(
      Option.some(contact({ maybeSavedName: Option.some('Ali') })),
    )
  })

  test('uses the first name when the name is empty', () => {
    expect(
      fromAction(contactAction({ jid: ALICE_PN, name: '', firstName: 'Ali' })),
    ).toStrictEqual(
      Option.some(contact({ maybeSavedName: Option.some('Ali') })),
    )
  })

  test('has no saved name when the action gives none', () => {
    expect(fromAction(contactAction({ jid: ALICE_PN }))).toStrictEqual(
      Option.some(contact()),
    )
  })

  test('keeps the lid of a phone-number contact', () => {
    expect(
      fromAction(contactAction({ jid: ALICE_PN, lid: ALICE_LID })),
    ).toStrictEqual(
      Option.some(contact({ maybeLid: Option.some(jid(ALICE_LID)) })),
    )
  })

  test('prefers the phone-number JID of pn over a LID jid', () => {
    expect(
      fromAction(
        contactAction({ jid: ALICE_LID, pn: ALICE_PN, name: 'Ali Smith' }),
      ),
    ).toStrictEqual(
      Option.some(
        contact({
          maybeLid: Option.some(jid(ALICE_LID)),
          maybeSavedName: Option.some('Ali Smith'),
        }),
      ),
    )
  })

  test('files the contact under the LID when no phone number is known', () => {
    expect(
      fromAction(contactAction({ jid: ALICE_LID, name: 'Ali Smith' })),
    ).toStrictEqual(
      Option.some(
        contact({
          jid: jid(ALICE_LID),
          maybeLid: Option.some(jid(ALICE_LID)),
          maybePhoneNumber: Option.none(),
          maybeSavedName: Option.some('Ali Smith'),
        }),
      ),
    )
  })
})

describe('withPushName', () => {
  test('sets the push name', () => {
    expect(withPushName(contact(), 'Alice')).toStrictEqual(
      contact({ maybePushName: Option.some('Alice') }),
    )
  })

  test('replaces the previous push name', () => {
    expect(
      withPushName(contact({ maybePushName: Option.some('Old') }), 'New')
        .maybePushName,
    ).toStrictEqual(Option.some('New'))
  })

  test('keeps the contact itself when the push name is the same', () => {
    const existing = contact({ maybePushName: Option.some('Alice') })

    expect(withPushName(existing, 'Alice')).toBe(existing)
  })
})

describe('merge', () => {
  const existing = contact({
    maybeLid: Option.some(jid(ALICE_LID)),
    maybeSavedName: Option.some('Ali (saved)'),
    maybePushName: Option.some('Old push'),
    maybeVerifiedName: Option.some('Alice Inc.'),
  })

  test('every Some of the incoming contact wins', () => {
    const incoming = contact({
      maybeLid: Option.some(jid('11111@lid')),
      maybePhoneNumber: Option.some(phoneNumber('5491100000000')),
      maybeSavedName: Option.some('Alice S.'),
      maybePushName: Option.some('New push'),
      maybeVerifiedName: Option.some('Alice Ltd.'),
    })

    expect(merge(existing, incoming)).toStrictEqual({
      ...incoming,
      jid: existing.jid,
    })
  })

  test('every None of the incoming contact keeps what existed', () => {
    expect(
      merge(existing, contact({ maybePhoneNumber: Option.none() })),
    ).toStrictEqual(existing)
  })

  test('mixes the two field by field', () => {
    expect(
      merge(
        existing,
        contact({
          maybePhoneNumber: Option.none(),
          maybePushName: Option.some('New push'),
        }),
      ),
    ).toStrictEqual({ ...existing, maybePushName: Option.some('New push') })
  })

  test('keeps the existing JID', () => {
    expect(
      merge(existing, contact({ jid: jid('5491100000000@s.whatsapp.net') }))
        .jid,
    ).toBe(existing.jid)
  })

  test('fills a contact that knew nothing', () => {
    const incoming = contact({
      maybeLid: Option.some(jid(ALICE_LID)),
      maybeSavedName: Option.some('Ali'),
    })

    expect(
      merge(contact({ maybePhoneNumber: Option.none() }), incoming),
    ).toStrictEqual(incoming)
  })
})
