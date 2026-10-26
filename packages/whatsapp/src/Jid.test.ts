import { Option } from 'effect'

import { assert, describe, it } from '@effect/vitest'

import * as Jid from './Jid'

describe('Jid.decode', () => {
  it('splits a plain user JID', () => {
    assert.deepStrictEqual(
      Jid.decode('15551234567@s.whatsapp.net'),
      Option.some({
        user: '15551234567',
        server: 's.whatsapp.net',
        domainType: Jid.DomainType.Whatsapp,
      }),
    )
  })

  it('reads the device suffix, including device 0', () => {
    assert.deepStrictEqual(
      Jid.decode('15551234567:12@s.whatsapp.net'),
      Option.some({
        user: '15551234567',
        server: 's.whatsapp.net',
        device: 12,
        domainType: 0,
      }),
    )
    assert.deepStrictEqual(
      Jid.decode('1:0@s.whatsapp.net'),
      Option.some({
        user: '1',
        server: 's.whatsapp.net',
        device: 0,
        domainType: 0,
      }),
    )
  })

  it('takes the domain type from the agent suffix', () => {
    assert.deepStrictEqual(
      Jid.decode('123_2:7@s.whatsapp.net'),
      Option.some({
        user: '123',
        server: 's.whatsapp.net',
        device: 7,
        agent: 2,
        domainType: 2,
      }),
    )
  })

  it('derives the domain type from lid, hosted and hosted.lid servers', () => {
    const domainType = (jid: string) =>
      Option.map(Jid.decode(jid), _ => _.domainType)
    assert.deepStrictEqual(domainType('5@lid'), Option.some(1))
    assert.deepStrictEqual(domainType('5:3@hosted'), Option.some(128))
    assert.deepStrictEqual(domainType('5:3@hosted.lid'), Option.some(129))
  })

  it('prefers the server over the agent for the domain type', () => {
    assert.deepStrictEqual(
      Jid.decode('5_3:1@lid'),
      Option.some({
        user: '5',
        server: 'lid',
        device: 1,
        agent: 3,
        domainType: 1,
      }),
    )
  })

  it('reads groups, newsletters, broadcasts and bots', () => {
    const server = (jid: string) => Option.map(Jid.decode(jid), _ => _.server)
    assert.deepStrictEqual(
      server('120363025246125486-1234567890@g.us'),
      Option.some('g.us'),
    )
    assert.deepStrictEqual(
      server('120363025246125486@newsletter'),
      Option.some('newsletter'),
    )
    assert.deepStrictEqual(server('status@broadcast'), Option.some('broadcast'))
    assert.deepStrictEqual(server('867051314767696@bot'), Option.some('bot'))
    assert.deepStrictEqual(server('13135550123@c.us'), Option.some('c.us'))
  })

  it('keeps everything after the first @ as the server', () => {
    assert.deepStrictEqual(
      Option.map(Jid.decodeLoose('a@b@c'), _ => _.server),
      Option.some('b@c'),
    )
  })

  it('returns None for strings that are not JIDs', () => {
    for (const bad of [
      '',
      'nope',
      'user@',
      '1:x@s.whatsapp.net',
      '1:@s.whatsapp.net',
      '1_x@s.whatsapp.net',
      '1:2:3@s.whatsapp.net',
      '1_2_3@s.whatsapp.net',
    ]) {
      assert.isTrue(Option.isNone(Jid.decode(bad)), bad)
    }
  })

  it('returns None for a server this library has no name for', () => {
    assert.isTrue(Option.isNone(Jid.decode('1@example.com')))
    assert.deepStrictEqual(
      Option.map(Jid.decodeLoose('1@example.com'), _ => _.server),
      Option.some('example.com'),
    )
  })
})

describe('Jid.encode', () => {
  it('writes user and server', () => {
    assert.strictEqual(
      Jid.encode('123', 's.whatsapp.net'),
      '123@s.whatsapp.net',
    )
  })

  it('writes device and agent suffixes', () => {
    assert.strictEqual(Jid.encode('123', 'lid', 4), '123:4@lid')
    assert.strictEqual(Jid.encode('123', 'lid', 4, 2), '123_2:4@lid')
    assert.strictEqual(Jid.encode('123', 'lid', undefined, 2), '123_2@lid')
  })

  it('omits a zero device or agent', () => {
    assert.strictEqual(Jid.encode('123', 'lid', 0, 0), '123@lid')
  })

  it('round-trips through decode', () => {
    for (const jid of [
      '123@s.whatsapp.net',
      '123:4@s.whatsapp.net',
      '123_2:4@lid',
      '120363025246125486-1234567890@g.us',
      '123:99@hosted.lid',
    ]) {
      const decoded = Option.getOrUndefined(Jid.decode(jid))
      assert.isDefined(decoded, jid)
      assert.strictEqual(
        Jid.encode(decoded.user, decoded.server, decoded.device, decoded.agent),
        jid,
      )
    }
  })
})

describe('Jid.normalizeUser', () => {
  it('strips the device and agent', () => {
    assert.strictEqual(
      Jid.normalizeUser('123_1:4@s.whatsapp.net'),
      '123@s.whatsapp.net',
    )
    assert.strictEqual(Jid.normalizeUser('123:4@lid'), '123@lid')
  })

  it('maps c.us to s.whatsapp.net', () => {
    assert.strictEqual(Jid.normalizeUser('123@c.us'), '123@s.whatsapp.net')
  })

  it('keeps the server of groups and unknown servers', () => {
    assert.strictEqual(Jid.normalizeUser('1-2@g.us'), '1-2@g.us')
    assert.strictEqual(Jid.normalizeUser('1:2@example.com'), '1@example.com')
  })

  it('returns an empty string for a non-JID', () => {
    assert.strictEqual(Jid.normalizeUser('nope'), '')
  })
})

describe('Jid.accountOf', () => {
  it('strips the device and agent', () => {
    assert.strictEqual(
      Jid.accountOf('123_1:4@s.whatsapp.net'),
      '123@s.whatsapp.net',
    )
    assert.strictEqual(
      Jid.accountOf('170291225460798:63@lid'),
      '170291225460798@lid',
    )
    assert.strictEqual(Jid.accountOf('123@lid'), '123@lid')
  })

  it('maps hosted and legacy servers to the regular ones', () => {
    assert.strictEqual(Jid.accountOf('123:99@hosted'), '123@s.whatsapp.net')
    assert.strictEqual(Jid.accountOf('123:99@hosted.lid'), '123@lid')
    assert.strictEqual(Jid.accountOf('123@c.us'), '123@s.whatsapp.net')
  })

  it('keeps groups, broadcasts and newsletters', () => {
    assert.strictEqual(Jid.accountOf('1-2@g.us'), '1-2@g.us')
    assert.strictEqual(
      Jid.accountOf('120363236428145013@g.us'),
      '120363236428145013@g.us',
    )
    assert.strictEqual(Jid.accountOf('status@broadcast'), 'status@broadcast')
    assert.strictEqual(Jid.accountOf('123@newsletter'), '123@newsletter')
  })

  it('returns a non-JID unchanged', () => {
    assert.strictEqual(Jid.accountOf('nope'), 'nope')
  })
})

describe('Jid.sameUser', () => {
  it('ignores device, agent and server', () => {
    assert.isTrue(Jid.sameUser('1@s.whatsapp.net', '1:5@s.whatsapp.net'))
    assert.isTrue(Jid.sameUser('1@c.us', '1@s.whatsapp.net'))
    assert.isTrue(Jid.sameUser('1_1@s.whatsapp.net', '1@lid'))
  })

  it('tells different users apart', () => {
    assert.isFalse(Jid.sameUser('1@s.whatsapp.net', '2@s.whatsapp.net'))
  })

  it('is false when either side is not a JID', () => {
    assert.isFalse(Jid.sameUser('1@s.whatsapp.net', 'nope'))
    assert.isFalse(Jid.sameUser('nope', 'nope'))
  })
})

describe('Jid.transferDevice', () => {
  it('moves the device of the first JID onto the second', () => {
    assert.strictEqual(
      Jid.transferDevice('111:7@s.whatsapp.net', '222@lid'),
      '222:7@lid',
    )
  })

  it('uses device 0 when the first JID has none', () => {
    assert.strictEqual(
      Jid.transferDevice('111@s.whatsapp.net', '222:9@lid'),
      '222@lid',
    )
  })

  it('returns the target unchanged when it is not a JID', () => {
    assert.strictEqual(Jid.transferDevice('111:7@lid', 'nope'), 'nope')
  })
})

describe('Jid predicates', () => {
  const cases: ReadonlyArray<
    readonly [string, (jid: string) => boolean, ReadonlyArray<string>]
  > = [
    ['isUser', Jid.isUser, ['1@s.whatsapp.net', '1:2@s.whatsapp.net']],
    ['isLid', Jid.isLid, ['1@lid', '1:2@lid']],
    ['isGroup', Jid.isGroup, ['1-2@g.us']],
    ['isBroadcast', Jid.isBroadcast, ['status@broadcast', '123@broadcast']],
    ['isStatusBroadcast', Jid.isStatusBroadcast, ['status@broadcast']],
    ['isNewsletter', Jid.isNewsletter, ['123@newsletter']],
    ['isHostedUser', Jid.isHostedUser, ['1:99@hosted']],
    ['isHostedLid', Jid.isHostedLid, ['1:99@hosted.lid']],
    ['isMetaAi', Jid.isMetaAi, ['867051314767696@bot']],
    ['isBot', Jid.isBot, ['13135550123@c.us', '13165550012@c.us']],
  ]
  const everything = cases.flatMap(([, , jids]) => jids)

  for (const [name, predicate, matching] of cases) {
    it(`${name} matches only its own kind`, () => {
      for (const jid of everything) {
        assert.strictEqual(predicate(jid), matching.includes(jid), jid)
      }
    })
  }

  it('isBot checks the phone number pattern and the c.us server', () => {
    assert.isFalse(Jid.isBot('13135550123@s.whatsapp.net'))
    assert.isFalse(Jid.isBot('1313555012@c.us'))
    assert.isFalse(Jid.isBot('99999999999@c.us'))
  })

  it('isHostedUser does not match hosted.lid', () => {
    assert.isFalse(Jid.isHostedUser('1@hosted.lid'))
    assert.isFalse(Jid.isHostedLid('1@hosted'))
  })
})

describe('Jid constants', () => {
  it('has the well-known addresses', () => {
    assert.strictEqual(Jid.S_WHATSAPP_NET, 's.whatsapp.net')
    assert.strictEqual(Jid.SERVER_JID, 's.whatsapp.net')
    assert.strictEqual(Jid.STATUS_BROADCAST, 'status@broadcast')
    assert.deepStrictEqual(Jid.DomainType, {
      Whatsapp: 0,
      Lid: 1,
      Hosted: 128,
      HostedLid: 129,
    })
  })
})
