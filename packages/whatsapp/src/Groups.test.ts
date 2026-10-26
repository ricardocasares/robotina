import { Result } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import { node } from './BinaryNode'
import type { BinaryNode } from './BinaryNode'
import { metadataQuery, parseMetadata } from './Groups'
import { MessageError } from './Messages'

const GROUP = '120363000000000001@g.us'
const ALICE = '15551230001@s.whatsapp.net'
const BOB = '15551230002@s.whatsapp.net'
const CAROL_LID = '99887766@lid'

const result = (group: BinaryNode) =>
  node('iq', { from: GROUP, type: 'result', id: '7' }, [group])

const failureOf = (
  parsed: Result.Result<unknown, MessageError>,
): MessageError => {
  if (Result.isSuccess(parsed)) return assert.fail('expected a failure')
  return parsed.failure
}

describe('metadataQuery', () => {
  it('asks the group for its interactive metadata', () => {
    assert.deepStrictEqual(metadataQuery(GROUP), {
      tag: 'iq',
      attrs: { to: GROUP, type: 'get', xmlns: 'w:g2' },
      content: [{ tag: 'query', attrs: { request: 'interactive' } }],
    })
  })
})

describe('parseMetadata', () => {
  const full = result(
    node(
      'group',
      {
        id: '120363000000000001',
        subject: 'Weekend plans',
        creator: `${ALICE.replace('@', ':3@')}`,
        creation: '1700000000',
        addressing_mode: 'lid',
      },
      [
        node('participant', { jid: ALICE, type: 'superadmin' }),
        node('participant', { jid: BOB, lid: '55443322@lid', type: 'admin' }),
        node('participant', { jid: CAROL_LID }),
        node('participant', { jid: BOB, type: 'member' }),
        node('description', { id: 'd1' }),
      ],
    ),
  )

  it('reads the id, subject, owner, addressing and members', () => {
    assert.deepStrictEqual(Result.getOrThrow(parseMetadata(full)), {
      id: GROUP,
      subject: 'Weekend plans',
      owner: ALICE,
      addressingMode: 'lid',
      participants: [
        { id: ALICE, admin: 'superadmin' },
        { id: BOB, lid: '55443322@lid', admin: 'admin' },
        { id: CAROL_LID },
        { id: BOB },
      ],
    })
  })

  it('keeps a full group JID as it is and defaults to phone number addressing', () => {
    const parsed = Result.getOrThrow(
      parseMetadata(result(node('group', { id: GROUP, subject: 'Plain' }, []))),
    )
    assert.strictEqual(parsed.id, GROUP)
    assert.strictEqual(parsed.addressingMode, 'pn')
    assert.strictEqual(parsed.owner, undefined)
    assert.deepStrictEqual(parsed.participants, [])
  })

  it('ignores a lid that is not a LID and participants without a jid', () => {
    const parsed = Result.getOrThrow(
      parseMetadata(
        result(
          node('group', { id: GROUP, subject: 'Odd' }, [
            node('participant', { jid: ALICE, lid: BOB }),
            node('participant', {}),
          ]),
        ),
      ),
    )
    assert.deepStrictEqual(parsed.participants, [{ id: ALICE }])
  })

  it('fails with the server error when there is no group', () => {
    const error = failureOf(
      parseMetadata(
        node('iq', { type: 'error', id: '7' }, [
          node('error', { code: '403', text: 'forbidden' }),
        ]),
      ),
    )
    assert.strictEqual(error._tag, 'MessageError')
    assert.strictEqual(error.reason, 'InvalidStanza')
    assert.include(error.message, '403 forbidden')
  })

  it('fails on a result without a group or without an id', () => {
    const bare = failureOf(parseMetadata(node('iq', { type: 'result' })))
    assert.strictEqual(bare.reason, 'InvalidStanza')
    assert.include(bare.message, 'missing <group>')

    const noId = failureOf(
      parseMetadata(result(node('group', { subject: 'Nameless' }))),
    )
    assert.strictEqual(noId.reason, 'InvalidStanza')
    assert.include(noId.message, 'missing group id')
  })
})
