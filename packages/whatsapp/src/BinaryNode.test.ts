import { Option } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import * as BinaryNode from './BinaryNode'

const { node } = BinaryNode

const utf8 = (text: string) => new TextEncoder().encode(text)

const tree = node('iq', { type: 'result' }, [
  node('list', {}, [node('user', { jid: '1@s.whatsapp.net' })]),
  node('count', {}, utf8('hi')),
  node('user', { jid: '2@s.whatsapp.net' }),
  node('user', { jid: '3@s.whatsapp.net' }),
  node('name', {}, 'Zoe'),
  node('empty'),
])

describe('BinaryNode.node', () => {
  it('drops attributes whose value is undefined', () => {
    assert.deepStrictEqual(node('a', { x: '1', y: undefined, z: '' }), {
      tag: 'a',
      attrs: { x: '1', z: '' },
    })
  })

  it('leaves out content when there is none', () => {
    assert.isFalse('content' in node('a'))
    assert.isFalse('content' in node('a', {}, undefined))
  })

  it('keeps empty content', () => {
    assert.deepStrictEqual(node('a', {}, ''), {
      tag: 'a',
      attrs: {},
      content: '',
    })
    assert.deepStrictEqual(node('a', {}, []), {
      tag: 'a',
      attrs: {},
      content: [],
    })
  })

  it('keeps an attribute called __proto__', () => {
    const attrs = Object.fromEntries([['__proto__', 'x']])
    assert.deepStrictEqual(Object.keys(node('a', attrs).attrs), ['__proto__'])
  })
})

describe('BinaryNode children', () => {
  it('child finds the first match', () => {
    const found = BinaryNode.child(tree, 'user')
    assert.deepStrictEqual(
      Option.map(found, _ => _.attrs.jid),
      Option.some('2@s.whatsapp.net'),
    )
  })

  it('child is None for a missing tag, text content or no node', () => {
    assert.isTrue(Option.isNone(BinaryNode.child(tree, 'nope')))
    assert.isTrue(Option.isNone(BinaryNode.child(node('a', {}, 'text'), 'x')))
    assert.isTrue(Option.isNone(BinaryNode.child(undefined, 'x')))
  })

  it('children returns every match in order', () => {
    assert.deepStrictEqual(
      BinaryNode.children(tree, 'user').map(_ => _.attrs.jid),
      ['2@s.whatsapp.net', '3@s.whatsapp.net'],
    )
    assert.deepStrictEqual(BinaryNode.children(undefined, 'user'), [])
    assert.deepStrictEqual(BinaryNode.children(node('a', {}, 'x'), 'user'), [])
  })

  it('allChildren is empty unless the content is a list', () => {
    assert.strictEqual(BinaryNode.allChildren(tree).length, 6)
    assert.deepStrictEqual(BinaryNode.allChildren(node('a', {}, 'x')), [])
    assert.deepStrictEqual(BinaryNode.allChildren(node('a', {}, utf8('x'))), [])
    assert.deepStrictEqual(BinaryNode.allChildren(node('a')), [])
  })
})

describe('BinaryNode child content', () => {
  it('childBytes returns bytes only', () => {
    assert.deepStrictEqual(
      BinaryNode.childBytes(tree, 'count'),
      Option.some(utf8('hi')),
    )
    assert.isTrue(Option.isNone(BinaryNode.childBytes(tree, 'name')))
    assert.isTrue(Option.isNone(BinaryNode.childBytes(tree, 'missing')))
  })

  it('childString returns text and decodes bytes as UTF-8', () => {
    assert.deepStrictEqual(
      BinaryNode.childString(tree, 'name'),
      Option.some('Zoe'),
    )
    assert.deepStrictEqual(
      BinaryNode.childString(tree, 'count'),
      Option.some('hi'),
    )
    assert.deepStrictEqual(
      BinaryNode.childString(node('a', {}, [node('t', {}, utf8('é☃'))]), 't'),
      Option.some('é☃'),
    )
    assert.isTrue(Option.isNone(BinaryNode.childString(tree, 'empty')))
    assert.isTrue(Option.isNone(BinaryNode.childString(tree, 'list')))
  })

  it('childUInt reads big-endian integers', () => {
    const holder = node('a', {}, [
      node('n', {}, Uint8Array.from([0x01, 0x02, 0x03, 0x04])),
    ])
    const read = (length: number) => BinaryNode.childUInt(holder, 'n', length)
    assert.deepStrictEqual(read(1), Option.some(0x01))
    assert.deepStrictEqual(read(2), Option.some(0x0102))
    assert.deepStrictEqual(read(3), Option.some(0x010203))
    assert.deepStrictEqual(read(4), Option.some(0x01020304))
  })

  it('childUInt does not go negative for the high bit', () => {
    const holder = node('a', {}, [
      node('n', {}, Uint8Array.from([0xff, 0xff, 0xff, 0xff])),
    ])
    assert.deepStrictEqual(
      BinaryNode.childUInt(holder, 'n', 4),
      Option.some(4294967295),
    )
  })

  it('childUInt is None for a short child, text or an unsafe value', () => {
    const holder = node('a', {}, [
      node('n', {}, Uint8Array.from([1, 2])),
      node('big', {}, new Uint8Array(8).fill(0xff)),
      node('s', {}, 'text'),
    ])
    assert.isTrue(Option.isNone(BinaryNode.childUInt(holder, 'n', 3)))
    assert.isTrue(Option.isNone(BinaryNode.childUInt(holder, 'big', 8)))
    assert.isTrue(Option.isNone(BinaryNode.childUInt(holder, 's', 1)))
    assert.isTrue(Option.isNone(BinaryNode.childUInt(undefined, 'n', 1)))
  })
})

describe('BinaryNode.errorOf', () => {
  it('reads code and text from the error child', () => {
    const reply = node('iq', { type: 'error' }, [
      node('error', { code: '404', text: 'item-not-found' }),
    ])
    assert.deepStrictEqual(
      BinaryNode.errorOf(reply),
      Option.some({ code: 404, text: 'item-not-found' }),
    )
  })

  it('defaults a missing text and an unreadable code', () => {
    const reply = node('iq', {}, [node('error', { code: 'x' })])
    assert.deepStrictEqual(
      BinaryNode.errorOf(reply),
      Option.some({ code: 0, text: 'Unknown error' }),
    )
  })

  it('is None without an error child', () => {
    assert.isTrue(
      Option.isNone(BinaryNode.errorOf(node('iq', { type: 'result' }))),
    )
  })
})

describe('BinaryNode.toXml', () => {
  it('renders attributes, nesting, text and hex bytes', () => {
    const xml = BinaryNode.toXml(
      node('iq', { to: 's.whatsapp.net', type: 'get' }, [
        node('ping'),
        node('name', {}, 'Zoe'),
        node('key', {}, Uint8Array.from([0xde, 0xad, 0xbe, 0xef])),
        node('list', {}, [node('item', { id: '1' })]),
      ]),
    )
    assert.strictEqual(
      xml,
      [
        "<iq to='s.whatsapp.net' type='get'>",
        '\t<ping/>',
        '\t<name>',
        '\t\tZoe',
        '\t</name>',
        '\t<key>',
        '\t\tdeadbeef',
        '\t</key>',
        '\t<list>',
        "\t\t<item id='1'/>",
        '\t</list>',
        '</iq>',
      ].join('\n'),
    )
  })

  it('renders an empty node on one line', () => {
    assert.strictEqual(BinaryNode.toXml(node('a')), '<a/>')
  })
})
