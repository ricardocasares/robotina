import { Effect, Schema } from 'effect'
import { Tool } from 'effect/ai'

import { assert, describe, it } from '@effect/vitest'

import type { ToolDefinition } from './Protocol'
import * as Reasoning from './Reasoning'
import * as ToolCalls from './ToolCalls'
import type { Parsed } from './ToolCalls'

// ---------------------------------------------------------------------------
// Fixtures: what real models write
// ---------------------------------------------------------------------------

/** Qwen3 / Hermes: one call after a sentence. */
const QWEN_SINGLE =
  'Let me check the weather for you.\n\n<tool_call>\n{"name": "get_weather", "arguments": {"city": "Paris", "units": "celsius"}}\n</tool_call>'

/** Qwen3: two parallel calls in separate blocks. */
const QWEN_PARALLEL =
  '<tool_call>\n{"name": "get_weather", "arguments": {"city": "Paris"}}\n</tool_call>\n<tool_call>\n{"name": "get_time", "arguments": {"timezone": "Europe/Paris"}}\n</tool_call>'

/** A call in the middle of the answer, with text on both sides. */
const QWEN_AROUND =
  'I will check.\n\n<tool_call>\n{"name": "get_weather", "arguments": {"city": "Oslo"}}\n</tool_call>\n\nThen I will convert it.'

/** SmolLM2: an array of calls in one block. */
const SMOLLM2_ARRAY =
  '<tool_call>[{"name": "get_weather", "arguments": {"city": "Paris"}}, {"name": "get_time", "arguments": {"timezone": "UTC"}}]</tool_call>'

/** LFM2: a Python-style call with commas and apostrophes inside quoted strings. */
const LFM2_PYTHON =
  "I will look that up.<|tool_call_start|>[search(query=\"what's the capital of France, exactly?\", limit=3, exact=True, tags=['geo', \"city\"], filters={'lang': 'en'}, cursor=None)]<|tool_call_end|>"

/** LFM2.5: JSON between the delimiters, text after. */
const LFM2_JSON =
  '<|tool_call_start|>[{"name": "get_time", "arguments": {"timezone": "UTC"}}]<|tool_call_end|>\nOne moment.'

/** LFM2: two Python-style calls in one block. */
const LFM2_TWO =
  '<|tool_call_start|>[get_weather(city="Paris"), get_time(timezone=\'UTC\')]<|tool_call_end|>'

/** Prompted fallback: a `tool_call` fence. */
const FENCE_TOOL_CALL =
  'Sure.\n```tool_call\n{"name": "get_weather", "arguments": {"city": "Paris"}}\n```\nDone.'

/** Prompted fallback: a `json` fence holding a call. */
const FENCE_JSON =
  '```json\n{"name": "get_weather", "arguments": {"city": "Paris"}}\n```'

/** Mistral: the marker, then an array of calls with ids. */
const MISTRAL =
  '[TOOL_CALLS] [{"name": "get_weather", "arguments": {"city": "Paris"}, "id": "9vcQ2f3Jp"}]'

/** Llama 3.1: the whole response is one call with `parameters`. */
const LLAMA_OBJECT = '{"name": "get_weather", "parameters": {"city": "Paris"}}'

/** Llama 3.2: the same with a `type` key. */
const LLAMA_TYPED =
  '{"type": "function", "name": "get_weather", "parameters": {"city": "Paris"}}'

/** The whole response is an array of calls. */
const LLAMA_ARRAY =
  '[{"name": "get_weather", "parameters": {"city": "Paris"}}, {"name": "get_time", "parameters": {}}]'

/** Arguments delivered as a JSON string. */
const STRING_ARGUMENTS =
  '<tool_call>{"name": "set", "arguments": "{\\"key\\": \\"a\\", \\"value\\": 1}"}</tool_call>'

/** Several JSON objects on separate lines in one block. */
const JSON_LINES =
  '<tool_call>\n{"name": "a", "arguments": {}}\n{"name": "b", "arguments": {"x": 1}}\n</tool_call>'

/** No arguments at all. */
const NO_ARGUMENTS = '<tool_call>{"name": "now"}</tool_call>'

/** Gemma 4: bare keys, strings in quote tokens, a map, a list, booleans and numbers. */
const GEMMA_SINGLE =
  'Let me look that up.<|tool_call>call:get_weather{city:<|"|>Paris, France<|"|>,units:<|"|>celsius<|"|>,days:3,detailed:true,coords:{lat:48.8,lon:2.3},tags:[<|"|>a<|"|>,<|"|>b<|"|>]}<tool_call|>'

/** Gemma 4: a comma, braces, brackets, JSON and quotes inside a string, plus nesting. */
const GEMMA_TRICKY =
  '<|tool_call>call:run_query{sql:<|"|>SELECT a, b FROM t WHERE x = \'}\' AND y IN (1,2); -- {"k": [1, 2]}<|"|>,limit:-5,ratio:1.5e2,filters:{owner:{name:<|"|>Ann<|"|>,roles:[<|"|>admin<|"|>,<|"|>dev<|"|>]},active:false,since:null},ids:[1,2,3],matrix:[[1,2],[3,4]],empty:<|"|><|"|>,note:<|"|>line1\nline2<|"|>}<tool_call|>'

/** Gemma 4: several calls are several consecutive blocks; empty arguments are `{}`. */
const GEMMA_PARALLEL =
  '<|tool_call>call:get_time{timezone:<|"|>UTC<|"|>}<tool_call|>\n<|tool_call>call:now{}<tool_call|>\nBoth done.'

/** Invalid JSON inside a block: must stay text. */
const MALFORMED =
  'Calling now: <tool_call>{"name": "get_weather", "arguments": {"city": }</tool_call> okay?'

/** A JSON fence that is data, not a call. */
const DATA_FENCE =
  'Here is the config:\n```json\n{"name": "app", "version": 2}\n```\nUse it.'

/** A JSON answer that happens to start the response. */
const JSON_ANSWER = '{"city": "Paris", "temperature": 18}'

/** Prose in brackets at the start of the response. */
const BRACKET_PROSE = '[Note] this is not a call, and [this] is neither.'

/** A Python-style block that does not parse: positional argument. */
const BAD_PYTHON = '<|tool_call_start|>[search("rain")]<|tool_call_end|>'

/** A block that never closes and does not parse. */
const TRUNCATED = 'Calling: <tool_call>{"name": "get_weather", "argu'

/** Gemma 4 blocks that do not match `call:name{…}`: must stay text. */
const GEMMA_BAD = [
  '<|tool_call>call:f{city:<|"|>Paris}<tool_call|>',
  '<|tool_call>get_weather{city:1}<tool_call|>',
  '<|tool_call>call:f{a:1} trailing<tool_call|>',
  '<|tool_call>call:f{a:}<tool_call|>',
  '<|tool_call>call:f{a:1<tool_call|>',
  '<|tool_call>call:f<tool_call|>',
  '<|tool_call>call:f{a b:1}<tool_call|>',
  '<|tool_call>{"name": "f", "arguments": {}}<tool_call|>',
]

interface Expected {
  readonly name: string
  readonly calls: ReadonlyArray<{
    readonly name: string
    readonly arguments: unknown
  }>
  readonly input: string
  /** `parse(input).text`: calls removed, blank lines collapsed. */
  readonly text: string
}

const call = (name: string, args: unknown) => ({ name, arguments: args })

const withCalls: ReadonlyArray<Expected> = [
  {
    name: 'qwen single',
    input: QWEN_SINGLE,
    calls: [call('get_weather', { city: 'Paris', units: 'celsius' })],
    text: 'Let me check the weather for you.',
  },
  {
    name: 'qwen parallel',
    input: QWEN_PARALLEL,
    calls: [
      call('get_weather', { city: 'Paris' }),
      call('get_time', { timezone: 'Europe/Paris' }),
    ],
    text: '',
  },
  {
    name: 'qwen around',
    input: QWEN_AROUND,
    calls: [call('get_weather', { city: 'Oslo' })],
    text: 'I will check.\n\nThen I will convert it.',
  },
  {
    name: 'smollm2 array',
    input: SMOLLM2_ARRAY,
    calls: [
      call('get_weather', { city: 'Paris' }),
      call('get_time', { timezone: 'UTC' }),
    ],
    text: '',
  },
  {
    name: 'lfm2 python',
    input: LFM2_PYTHON,
    calls: [
      call('search', {
        query: "what's the capital of France, exactly?",
        limit: 3,
        exact: true,
        tags: ['geo', 'city'],
        filters: { lang: 'en' },
        cursor: null,
      }),
    ],
    text: 'I will look that up.',
  },
  {
    name: 'lfm2 json',
    input: LFM2_JSON,
    calls: [call('get_time', { timezone: 'UTC' })],
    text: 'One moment.',
  },
  {
    name: 'lfm2 two python calls',
    input: LFM2_TWO,
    calls: [
      call('get_weather', { city: 'Paris' }),
      call('get_time', { timezone: 'UTC' }),
    ],
    text: '',
  },
  {
    name: 'tool_call fence',
    input: FENCE_TOOL_CALL,
    calls: [call('get_weather', { city: 'Paris' })],
    text: 'Sure.\nDone.',
  },
  {
    name: 'json fence',
    input: FENCE_JSON,
    calls: [call('get_weather', { city: 'Paris' })],
    text: '',
  },
  {
    name: 'mistral',
    input: MISTRAL,
    calls: [call('get_weather', { city: 'Paris' })],
    text: '',
  },
  {
    name: 'llama object',
    input: LLAMA_OBJECT,
    calls: [call('get_weather', { city: 'Paris' })],
    text: '',
  },
  {
    name: 'llama typed',
    input: LLAMA_TYPED,
    calls: [call('get_weather', { city: 'Paris' })],
    text: '',
  },
  {
    name: 'llama array',
    input: LLAMA_ARRAY,
    calls: [call('get_weather', { city: 'Paris' }), call('get_time', {})],
    text: '',
  },
  {
    name: 'string arguments',
    input: STRING_ARGUMENTS,
    calls: [call('set', { key: 'a', value: 1 })],
    text: '',
  },
  {
    name: 'json lines',
    input: JSON_LINES,
    calls: [call('a', {}), call('b', { x: 1 })],
    text: '',
  },
  {
    name: 'no arguments',
    input: NO_ARGUMENTS,
    calls: [call('now', {})],
    text: '',
  },
  {
    name: 'gemma single',
    input: GEMMA_SINGLE,
    calls: [
      call('get_weather', {
        city: 'Paris, France',
        units: 'celsius',
        days: 3,
        detailed: true,
        coords: { lat: 48.8, lon: 2.3 },
        tags: ['a', 'b'],
      }),
    ],
    text: 'Let me look that up.',
  },
  {
    name: 'gemma tricky strings and nesting',
    input: GEMMA_TRICKY,
    calls: [
      call('run_query', {
        sql: 'SELECT a, b FROM t WHERE x = \'}\' AND y IN (1,2); -- {"k": [1, 2]}',
        limit: -5,
        ratio: 150,
        filters: {
          owner: { name: 'Ann', roles: ['admin', 'dev'] },
          active: false,
          since: null,
        },
        ids: [1, 2, 3],
        matrix: [
          [1, 2],
          [3, 4],
        ],
        empty: '',
        note: 'line1\nline2',
      }),
    ],
    text: '',
  },
  {
    name: 'gemma parallel',
    input: GEMMA_PARALLEL,
    calls: [call('get_time', { timezone: 'UTC' }), call('now', {})],
    text: 'Both done.',
  },
]

const withoutCalls: ReadonlyArray<readonly [string, string]> = [
  ['malformed json', MALFORMED],
  ['data fence', DATA_FENCE],
  ['json answer', JSON_ANSWER],
  ['bracket prose', BRACKET_PROSE],
  ['bad python', BAD_PYTHON],
  ['truncated block', TRUNCATED],
  ...GEMMA_BAD.map((input, index): readonly [string, string] => [
    `bad gemma block ${index}`,
    input,
  ]),
  ['plain', 'Paris is the capital of France.'],
  ['code block', 'Use:\n```python\nprint("hi")\n```\n'],
  ['angle brackets', 'if a < b and c > d then <b>bold</b>'],
  ['empty', ''],
  ['whitespace', ' \n '],
]

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const summarise = (parsed: Parsed) =>
  parsed.toolCalls.map(({ name, arguments: args }) => ({
    name,
    arguments: args,
  }))

/** Streams `chunks` through the detector and returns the combined output. */
const stream = (chunks: ReadonlyArray<string>): Parsed => {
  let state = ToolCalls.emptyState
  let text = ''
  const toolCalls: Array<Parsed['toolCalls'][number]> = []
  for (const chunk of chunks) {
    const [next, parsed] = ToolCalls.push(state, chunk)
    state = next
    text += parsed.text
    toolCalls.push(...parsed.toolCalls)
  }
  const rest = ToolCalls.flush(state)
  return {
    text: text + rest.text,
    toolCalls: [...toolCalls, ...rest.toolCalls],
  }
}

const chunksOf = (value: string, size: number): ReadonlyArray<string> => {
  const chunks: Array<string> = []
  for (let index = 0; index < value.length; index += size) {
    chunks.push(value.slice(index, index + size))
  }
  return chunks
}

/** Deterministic pseudo-random numbers in `[0, 1)` (mulberry32). */
const random = (seed: number): (() => number) => {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const randomChunks = (value: string, seed: number): ReadonlyArray<string> => {
  const next = random(seed)
  const chunks: Array<string> = []
  let index = 0
  while (index < value.length) {
    const size = 1 + Math.floor(next() * 12)
    chunks.push(value.slice(index, index + size))
    index += size
  }
  return chunks
}

/** Removes each call's `raw` from `input`, in order; what is left must be the text. */
const remainder = (input: string, parsed: Parsed): string => {
  let rest = input
  for (const { raw } of parsed.toolCalls) {
    const index = rest.indexOf(raw)
    assert.isAtLeast(index, 0, `raw ${JSON.stringify(raw)} is not in the input`)
    rest = rest.slice(0, index) + rest.slice(index + raw.length)
  }
  return rest
}

const assertNoLoss = (input: string, parsed: Parsed, label: string): void => {
  assert.strictEqual(parsed.text, remainder(input, parsed), label)
}

const chunkings = (input: string): ReadonlyArray<ReadonlyArray<string>> => [
  [input],
  chunksOf(input, 1),
  chunksOf(input, 3),
  chunksOf(input, 7),
  ...Array.from({ length: 20 }, (_, seed) => randomChunks(input, seed + 1)),
]

// ---------------------------------------------------------------------------
// parse
// ---------------------------------------------------------------------------

describe('ToolCalls.parse', () => {
  for (const expected of withCalls) {
    it(`recovers the calls of: ${expected.name}`, () => {
      const parsed = ToolCalls.parse(expected.input)
      assert.deepStrictEqual(summarise(parsed), expected.calls)
      assert.strictEqual(parsed.text, expected.text)
    })
  }

  for (const [name, input] of withoutCalls) {
    it(`leaves the output without calls unchanged: ${name}`, () => {
      const parsed = ToolCalls.parse(input)
      assert.deepStrictEqual(parsed.toolCalls, [])
      assert.strictEqual(parsed.text, input)
    })
  }

  it('keeps the exact source of each call in raw, the first call of a block carrying it all', () => {
    const [first, second] = ToolCalls.parse(SMOLLM2_ARRAY).toolCalls
    assert.strictEqual(first?.raw, SMOLLM2_ARRAY)
    assert.strictEqual(second?.raw, '')
    const parallel = ToolCalls.parse(QWEN_PARALLEL).toolCalls
    assert.deepStrictEqual(
      parallel.map(call => call.raw),
      [
        '<tool_call>\n{"name": "get_weather", "arguments": {"city": "Paris"}}\n</tool_call>',
        '<tool_call>\n{"name": "get_time", "arguments": {"timezone": "Europe/Paris"}}\n</tool_call>',
      ],
    )
  })

  it('accepts parameters as an alias of arguments and prefers arguments', () => {
    const parsed = ToolCalls.parse(
      '<tool_call>{"name": "a", "parameters": {"x": 1}}</tool_call><tool_call>{"name": "b", "arguments": {"y": 2}, "parameters": {"z": 3}}</tool_call>',
    )
    assert.deepStrictEqual(summarise(parsed), [
      call('a', { x: 1 }),
      call('b', { y: 2 }),
    ])
  })

  it('decodes string arguments when they are JSON and keeps them otherwise', () => {
    const parsed = ToolCalls.parse(
      '<tool_call>{"name": "a", "arguments": "plain words"}</tool_call><tool_call>{"name": "b", "arguments": null}</tool_call>',
    )
    assert.deepStrictEqual(summarise(parsed), [
      call('a', 'plain words'),
      call('b', {}),
    ])
  })

  it('collapses the blank lines around every removed call', () => {
    const parsed = ToolCalls.parse(
      'First.\n\n\n<tool_call>{"name": "a"}</tool_call>\n\n\n\nSecond.\n<tool_call>{"name": "b"}</tool_call>\nThird.\n\n<tool_call>{"name": "c"}</tool_call>\n\n',
    )
    assert.strictEqual(parsed.text, 'First.\n\nSecond.\nThird.')
    assert.strictEqual(parsed.toolCalls.length, 3)
  })

  it('joins text on both sides of an inline call with a space', () => {
    assert.strictEqual(
      ToolCalls.parse('Wait <tool_call>{"name": "a"}</tool_call> now.').text,
      'Wait now.',
    )
    assert.strictEqual(
      ToolCalls.parse('No gap<tool_call>{"name": "a"}</tool_call>here').text,
      'No gaphere',
    )
  })

  it('requires arguments in a json fence, not in a tool_call block', () => {
    assert.strictEqual(
      ToolCalls.parse('```json\n{"name": "x"}\n```').toolCalls.length,
      0,
    )
    assert.strictEqual(
      ToolCalls.parse('```tool_call\n{"name": "x"}\n```').toolCalls.length,
      1,
    )
  })

  it('does not take a longer language tag for a call fence', () => {
    for (const fence of [
      '```jsonl',
      '```json5',
      '```tool_calls',
      '```tool_call_x',
    ]) {
      const input = `${fence}\n{"name": "x", "arguments": {}}\n\`\`\``
      const parsed = ToolCalls.parse(input)
      assert.deepStrictEqual(parsed.toolCalls, [], fence)
      assert.strictEqual(parsed.text, input, fence)
    }
  })

  it('parses Python literals', () => {
    const parsed = ToolCalls.parse(
      '<|tool_call_start|>[f(a=-1.5e2, b=True, c=False, d=None, e=(1, 2), f={"k": [1, {\'z\': None}]}, g=bare_word, h="tab\\there \\u0041")]<|tool_call_end|>',
    )
    assert.deepStrictEqual(summarise(parsed), [
      call('f', {
        a: -150,
        b: true,
        c: false,
        d: null,
        e: [1, 2],
        f: { k: [1, { z: null }] },
        g: 'bare_word',
        h: 'tab\there A',
      }),
    ])
  })

  it('reads unescaped apostrophes in single-quoted Python strings', () => {
    const parsed = ToolCalls.parse(
      "<|tool_call_start|>[say(text='it's fine, really', other='isn\\'t it')]<|tool_call_end|>",
    )
    assert.deepStrictEqual(summarise(parsed), [
      call('say', { text: "it's fine, really", other: "isn't it" }),
    ])
  })

  it('reads Python calls without brackets, a trailing comma and no arguments', () => {
    assert.deepStrictEqual(
      summarise(ToolCalls.parse('<|tool_call_start|>now()<|tool_call_end|>')),
      [call('now', {})],
    )
    assert.deepStrictEqual(
      summarise(
        ToolCalls.parse(
          '<|tool_call_start|>[f(a=1,), g(b=2),]<|tool_call_end|>',
        ),
      ),
      [call('f', { a: 1 }), call('g', { b: 2 })],
    )
  })

  it('leaves unparseable Python-style blocks as text', () => {
    for (const body of [
      '[f(a=)]',
      '[f(a=1',
      '[f(a=1)) ]',
      '[f(1)]',
      '[f(a==1)]',
      '[f(a=1)] and more',
      '[]',
      'just words',
    ]) {
      const input = `<|tool_call_start|>${body}<|tool_call_end|>`
      const parsed = ToolCalls.parse(input)
      assert.deepStrictEqual(parsed.toolCalls, [], body)
      assert.strictEqual(parsed.text, input, body)
    }
  })

  it('does not treat property names of Object as Python literals', () => {
    const parsed = ToolCalls.parse(
      '<|tool_call_start|>[f(a=constructor, b=toString)]<|tool_call_end|>',
    )
    assert.deepStrictEqual(summarise(parsed), [
      call('f', { a: 'constructor', b: 'toString' }),
    ])
  })

  it('reads Gemma 4 strings verbatim up to the next quote token, not as JSON strings', () => {
    const parsed = ToolCalls.parse(
      '<|tool_call>call:f{a:<|"|>"quoted" \\n, } ] <|<|"|>,b:<|"|>\'single\'<|"|>}<tool_call|>',
    )
    assert.deepStrictEqual(summarise(parsed), [
      call('f', { a: '"quoted" \\n, } ] <|', b: "'single'" }),
    ])
  })

  it('reads Gemma 4 keys in quote tokens and bare words', () => {
    const parsed = ToolCalls.parse(
      '<|tool_call>call:f{<|"|>odd key<|"|>:1,mode:fast,none:None}<tool_call|>',
    )
    assert.deepStrictEqual(summarise(parsed), [
      call('f', { 'odd key': 1, mode: 'fast', none: null }),
    ])
  })

  it('keeps the whole Gemma 4 block as raw', () => {
    const [only] = ToolCalls.parse(GEMMA_SINGLE).toolCalls
    assert.strictEqual(
      only?.raw,
      GEMMA_SINGLE.replace('Let me look that up.', ''),
    )
  })

  it('recovers a Gemma 4 call after its reasoning channel', () => {
    const output =
      '<|channel>thought\nThe user wants the time.<channel|><|tool_call>call:get_time{timezone:<|"|>UTC<|"|>}<tool_call|>'
    const segments = Reasoning.split(output)
    assert.deepStrictEqual(
      segments.map(segment => segment._tag),
      ['Reasoning', 'Text'],
    )
    const answer = segments.flatMap(segment =>
      segment._tag === 'Text' ? [segment.text] : [],
    )
    const parsed = ToolCalls.parse(answer.join(''))
    assert.deepStrictEqual(summarise(parsed), [
      call('get_time', { timezone: 'UTC' }),
    ])
    assert.strictEqual(parsed.text, '')
  })

  it('parses a call that is followed by trailing output of an unclosed block', () => {
    const parsed = ToolCalls.parse(
      '<tool_call>\n{"name": "a", "arguments": {}}\n',
    )
    assert.deepStrictEqual(summarise(parsed), [call('a', {})])
    assert.strictEqual(parsed.text, '')
  })
})

// ---------------------------------------------------------------------------
// push / flush
// ---------------------------------------------------------------------------

describe('ToolCalls streaming', () => {
  it('recovers the same calls at every chunking, without losing or duplicating a character', () => {
    for (const expected of withCalls) {
      for (const [index, chunks] of chunkings(expected.input).entries()) {
        const label = `${expected.name} / chunking ${index}`
        const parsed = stream(chunks)
        assert.deepStrictEqual(summarise(parsed), expected.calls, label)
        assertNoLoss(expected.input, parsed, label)
      }
    }
  })

  it('returns output without calls verbatim at every chunking', () => {
    for (const [name, input] of withoutCalls) {
      for (const [index, chunks] of chunkings(input).entries()) {
        const parsed = stream(chunks)
        assert.deepStrictEqual(parsed.toolCalls, [], `${name} / ${index}`)
        assert.strictEqual(parsed.text, input, `${name} / ${index}`)
      }
    }
  })

  it('agrees with parse on the calls', () => {
    for (const expected of withCalls) {
      assert.deepStrictEqual(
        stream(chunksOf(expected.input, 3)).toolCalls,
        ToolCalls.parse(expected.input).toolCalls,
        expected.name,
      )
    }
  })

  it('emits text before a call as soon as the marker is seen', () => {
    const [state, first] = ToolCalls.push(
      ToolCalls.emptyState,
      'Let me check.\n\n<tool_call>{"name": "a"',
    )
    assert.strictEqual(first.text, 'Let me check.\n\n')
    assert.deepStrictEqual(first.toolCalls, [])
    const [, second] = ToolCalls.push(state, '}</tool_call> Done.')
    assert.strictEqual(second.text, ' Done.')
    assert.deepStrictEqual(summarise(second), [call('a', {})])
    assert.strictEqual(
      second.toolCalls[0]?.raw,
      '<tool_call>{"name": "a"}</tool_call>',
    )
  })

  it('holds back text that may be the start of a marker', () => {
    let [state, parsed] = ToolCalls.push(ToolCalls.emptyState, 'Hello <tool_')
    assert.strictEqual(parsed.text, 'Hello ')
    ;[state, parsed] = ToolCalls.push(state, 'ca')
    assert.strictEqual(parsed.text, '')
    ;[state, parsed] = ToolCalls.push(state, 'ndy> is not a marker')
    assert.strictEqual(parsed.text, '<tool_candy> is not a marker')
    assert.strictEqual(ToolCalls.flush(state).text, '')
  })

  it('holds back every partial marker of every syntax', () => {
    for (const marker of [
      '<tool_call>',
      '<|tool_call_start|>',
      '<|tool_call>',
      '```tool_call',
      '```tool-call',
      '```json',
      '[TOOL_CALLS]',
    ]) {
      for (let length = 1; length < marker.length; length++) {
        const [state, parsed] = ToolCalls.push(
          ToolCalls.emptyState,
          `x ${marker.slice(0, length)}`,
        )
        assert.strictEqual(parsed.text, 'x ', `${marker.slice(0, length)}`)
        assert.strictEqual(ToolCalls.flush(state).text, marker.slice(0, length))
      }
    }
  })

  it('buffers a block until its end marker, then emits the calls', () => {
    let [state, parsed] = ToolCalls.push(
      ToolCalls.emptyState,
      'a<tool_call>{"name"',
    )
    assert.strictEqual(parsed.text, 'a')
    ;[state, parsed] = ToolCalls.push(state, ': "f", "arguments": {}}</tool')
    assert.deepStrictEqual(parsed, { text: '', toolCalls: [] })
    ;[state, parsed] = ToolCalls.push(state, '_call>b')
    assert.strictEqual(parsed.text, 'b')
    assert.deepStrictEqual(summarise(parsed), [call('f', {})])
  })

  it('emits a block that does not parse as text, once it is complete', () => {
    let [state, parsed] = ToolCalls.push(
      ToolCalls.emptyState,
      '<tool_call>{"name": oops}',
    )
    assert.deepStrictEqual(parsed, { text: '', toolCalls: [] })
    ;[state, parsed] = ToolCalls.push(state, '</tool_call> after')
    assert.strictEqual(
      parsed.text,
      '<tool_call>{"name": oops}</tool_call> after',
    )
    assert.deepStrictEqual(parsed.toolCalls, [])
    assert.deepStrictEqual(ToolCalls.flush(state), { text: '', toolCalls: [] })
  })

  it('parses a block the stream ended in as it stands', () => {
    const [state, parsed] = ToolCalls.push(
      ToolCalls.emptyState,
      'Ok <tool_call>\n{"name": "a", "arguments": {"x": 1}}\n',
    )
    assert.strictEqual(parsed.text, 'Ok ')
    const flushed = ToolCalls.flush(state)
    assert.deepStrictEqual(summarise(flushed), [call('a', { x: 1 })])
    assert.strictEqual(
      flushed.toolCalls[0]?.raw,
      '<tool_call>\n{"name": "a", "arguments": {"x": 1}}\n',
    )
  })

  it('returns an unfinished block that does not parse as text at flush', () => {
    const [state, parsed] = ToolCalls.push(ToolCalls.emptyState, TRUNCATED)
    assert.strictEqual(parsed.text, 'Calling: ')
    assert.deepStrictEqual(ToolCalls.flush(state), {
      text: '<tool_call>{"name": "get_weather", "argu',
      toolCalls: [],
    })
  })

  it('gives up on a marker followed by something that cannot be a block', () => {
    const [state, parsed] = ToolCalls.push(
      ToolCalls.emptyState,
      '[TOOL_CALLS]name{"a": 1} then ```jsonl more',
    )
    assert.strictEqual(
      parsed.text,
      '[TOOL_CALLS]name{"a": 1} then ```jsonl more',
    )
    assert.strictEqual(ToolCalls.flush(state).text, '')
  })

  it('recognises a whole-response call only at flush, withholding it until then', () => {
    let [state, parsed] = ToolCalls.push(
      ToolCalls.emptyState,
      '{"name": "get_weather", "param',
    )
    assert.deepStrictEqual(parsed, { text: '', toolCalls: [] })
    ;[state, parsed] = ToolCalls.push(state, 'eters": {"city": "Paris"}}')
    assert.deepStrictEqual(parsed, { text: '', toolCalls: [] })
    ;[state, parsed] = ToolCalls.push(state, '\n')
    assert.deepStrictEqual(parsed, { text: '', toolCalls: [] })
    const flushed = ToolCalls.flush(state)
    assert.deepStrictEqual(summarise(flushed), [
      call('get_weather', { city: 'Paris' }),
    ])
    assert.strictEqual(flushed.text, '')
    assert.strictEqual(
      flushed.toolCalls[0]?.raw,
      '{"name": "get_weather", "parameters": {"city": "Paris"}}\n',
    )
  })

  it('releases leading JSON as text as soon as it cannot be a call', () => {
    // A complete JSON value that is not a call.
    let [state, parsed] = ToolCalls.push(
      ToolCalls.emptyState,
      '{"city": "Paris"',
    )
    assert.strictEqual(parsed.text, '')
    ;[state, parsed] = ToolCalls.push(state, '}')
    assert.strictEqual(parsed.text, '{"city": "Paris"}')
    // Prose in brackets, at its second character.
    ;[state, parsed] = ToolCalls.push(ToolCalls.emptyState, '[N')
    assert.strictEqual(parsed.text, '[N')
    // A bare word that is not a JSON token.
    ;[state, parsed] = ToolCalls.push(ToolCalls.emptyState, '[this')
    assert.strictEqual(parsed.text, '[this')
    // A call followed by more text is just text.
    ;[state, parsed] = ToolCalls.push(
      ToolCalls.emptyState,
      '{"name": "a", "arguments": {}} and more',
    )
    assert.strictEqual(parsed.text, '{"name": "a", "arguments": {}} and more')
    assert.deepStrictEqual(parsed.toolCalls, [])
    assert.strictEqual(ToolCalls.flush(state).text, '')
  })

  it('releases leading JSON that never completes as text at flush', () => {
    const [state, parsed] = ToolCalls.push(
      ToolCalls.emptyState,
      '{"name": "a", "arg',
    )
    assert.strictEqual(parsed.text, '')
    assert.deepStrictEqual(ToolCalls.flush(state), {
      text: '{"name": "a", "arg',
      toolCalls: [],
    })
  })

  it('does not look for a whole-response call after other text', () => {
    const parsed = stream(['Answer: ', LLAMA_OBJECT])
    assert.deepStrictEqual(parsed.toolCalls, [])
    assert.strictEqual(parsed.text, `Answer: ${LLAMA_OBJECT}`)
  })

  it('treats leading whitespace as part of the response and keeps it', () => {
    const parsed = stream(['\n  ', '{"name": "a", "arguments": {}}', '\n'])
    assert.deepStrictEqual(summarise(parsed), [call('a', {})])
    assert.strictEqual(parsed.text, '')
    assert.strictEqual(
      parsed.toolCalls[0]?.raw,
      '\n  {"name": "a", "arguments": {}}\n',
    )
  })

  it('finds a marker after whitespace and JSON-looking text it rejected', () => {
    const input = '[Note] see <tool_call>{"name": "a"}</tool_call>'
    const parsed = stream(chunksOf(input, 2))
    assert.deepStrictEqual(summarise(parsed), [call('a', {})])
    assert.strictEqual(parsed.text, '[Note] see ')
  })

  it('handles an empty stream', () => {
    assert.deepStrictEqual(ToolCalls.flush(ToolCalls.emptyState), {
      text: '',
      toolCalls: [],
    })
    assert.deepStrictEqual(ToolCalls.push(ToolCalls.emptyState, '')[1], {
      text: '',
      toolCalls: [],
    })
  })

  it('gives the same result at any chunking of random sequences of valid and broken blocks', () => {
    const constructs = [
      '<tool_call>{"name": "f", "arguments": {"a": 1}}</tool_call>',
      '<tool_call>\n{"name": "g", "arguments": {}}\n</tool_call>',
      '<tool_call>{"name": broken}</tool_call>',
      "<|tool_call_start|>[f(a=\"x, y\", b='it's')]<|tool_call_end|>",
      '<|tool_call_start|>[f(a=)]<|tool_call_end|>',
      '```tool_call\n{"name": "g", "arguments": {}}\n```',
      '```json\n{"name": "h", "arguments": {"k": [1, 2]}}\n```',
      '```json\n{"x": 1}\n```',
      '[TOOL_CALLS][{"name": "m", "arguments": {}}]',
      '[TOOL_CALLS]nope',
      '<|tool_call>call:f{a:<|"|>x, }<|"|>,b:[1,{c:true}]}<tool_call|>',
      '<|tool_call>call:f{a:}<tool_call|>',
      '{"name": "w", "parameters": {}}',
      '[{"name": "w", "parameters": {}}]',
      'hello ',
      'Sure.\n\n',
      '\n',
      '<tool_',
      '```',
      '[',
      '{',
    ]
    let withCalls = 0
    for (let seed = 1; seed <= 300; seed++) {
      const next = random(seed * 104729)
      let input = ''
      for (let index = 0; index < 1 + Math.floor(next() * 6); index++) {
        input += constructs[Math.floor(next() * constructs.length)]
      }
      const label = `seed ${seed}: ${JSON.stringify(input)}`
      const reference = stream([input])
      if (reference.toolCalls.length > 0) withCalls++
      assertNoLoss(input, reference, label)
      assert.deepStrictEqual(
        ToolCalls.parse(input).toolCalls,
        reference.toolCalls,
        label,
      )
      for (const chunks of [
        chunksOf(input, 1),
        chunksOf(input, 5),
        randomChunks(input, seed),
      ]) {
        assert.deepStrictEqual(stream(chunks), reference, label)
      }
    }
    assert.isAbove(
      withCalls,
      150,
      'the generated inputs should mostly hold calls',
    )
  })

  it('gives the same result at any chunking of random marker soup, losing nothing', () => {
    const tokens = [
      '<tool_call>',
      '</tool_call>',
      '<|tool_call_start|>',
      '<|tool_call_end|>',
      '```json',
      '```tool_call',
      '```',
      '[TOOL_CALLS]',
      '<|tool_call>',
      '<tool_call|>',
      '<|"|>',
      '{"name": "f", "arguments": {"a": 1}}',
      '[f(a=1)]',
      '{',
      '}',
      '[',
      ']',
      '"',
      'text ',
      '\n',
      ' ',
      '<',
      '`',
      ',',
    ]
    for (let seed = 1; seed <= 250; seed++) {
      const next = random(seed * 7919)
      let input = ''
      for (let index = 0; index < 14; index++) {
        input += tokens[Math.floor(next() * tokens.length)]
      }
      const label = `seed ${seed}: ${JSON.stringify(input)}`
      const reference = stream([input])
      assertNoLoss(input, reference, label)
      assert.deepStrictEqual(
        ToolCalls.parse(input).toolCalls,
        reference.toolCalls,
        label,
      )
      for (const chunks of [chunksOf(input, 1), randomChunks(input, seed)]) {
        const parsed = stream(chunks)
        assert.deepStrictEqual(parsed, reference, label)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// toDefinitions
// ---------------------------------------------------------------------------

describe('ToolCalls.toDefinitions', () => {
  const weather = Tool.make('get_weather', {
    description: 'Gets the current weather for a city.',
    parameters: Schema.Struct({
      city: Schema.String.annotate({ description: 'The city name' }),
    }),
    success: Schema.String,
  })
  const ping = Tool.make('ping')
  const dynamic = Tool.dynamic('lookup', {
    description: 'A dynamic tool',
    parameters: {
      type: 'object',
      properties: { key: { type: 'string' } },
      required: ['key'],
    },
  })
  const webSearch = Tool.providerDefined({
    id: 'openai.web_search',
    customName: 'OpenAiWebSearch',
    providerName: 'web_search',
    args: Schema.Struct({}),
  })({})

  it.effect('converts tools with their description and JSON Schema', () =>
    Effect.gen(function* () {
      const definitions = yield* ToolCalls.toDefinitions([
        weather,
        ping,
        dynamic,
      ])
      assert.deepStrictEqual(definitions, [
        {
          name: 'get_weather',
          description: 'Gets the current weather for a city.',
          parameters: {
            type: 'object',
            properties: {
              city: { type: 'string', description: 'The city name' },
            },
            required: ['city'],
            additionalProperties: true,
          },
        },
        {
          name: 'ping',
          parameters: { type: 'object', additionalProperties: false },
        },
        {
          name: 'lookup',
          description: 'A dynamic tool',
          parameters: {
            type: 'object',
            properties: { key: { type: 'string' } },
            required: ['key'],
          },
        },
      ])
    }),
  )

  it.effect('converts an empty list to an empty list', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* ToolCalls.toDefinitions([]), [])
    }),
  )

  it.effect('rejects provider-defined tools with UnsupportedInput', () =>
    Effect.gen(function* () {
      const error = yield* ToolCalls.toDefinitions([weather, webSearch]).pipe(
        Effect.flip,
      )
      assert.strictEqual(error.reason, 'UnsupportedInput')
      assert.include(error.message, 'OpenAiWebSearch')
    }),
  )
})

// ---------------------------------------------------------------------------
// instructions
// ---------------------------------------------------------------------------

describe('ToolCalls.instructions', () => {
  const tools: ReadonlyArray<ToolDefinition> = [
    {
      name: 'get_weather',
      description: 'Gets the weather',
      parameters: { type: 'object', properties: { city: { type: 'string' } } },
    },
    { name: 'get_time', parameters: { type: 'object' } },
  ]

  it('says nothing for auto with native support, and when there are no tools', () => {
    assert.isUndefined(
      ToolCalls.instructions({ tools, toolChoice: 'auto', nativeTools: true }),
    )
    assert.isUndefined(
      ToolCalls.instructions({
        tools: [],
        toolChoice: 'auto',
        nativeTools: false,
      }),
    )
    assert.isUndefined(
      ToolCalls.instructions({
        tools: [],
        toolChoice: 'required',
        nativeTools: true,
      }),
    )
  })

  it('says nothing for the none choice', () => {
    for (const nativeTools of [true, false]) {
      assert.isUndefined(
        ToolCalls.instructions({ tools, toolChoice: 'none', nativeTools }),
      )
    }
  })

  it('teaches the call format and lists the tools when the template has no tool support', () => {
    const text = ToolCalls.instructions({
      tools,
      toolChoice: 'auto',
      nativeTools: false,
    })
    assert.isString(text)
    assert.include(text, '<tool_call>')
    assert.include(text, '</tool_call>')
    assert.include(text, '"arguments"')
    for (const tool of tools) {
      assert.include(text, JSON.stringify(tool))
    }
    // The syntax it teaches is the one the parser reads back.
    const example = text?.match(/<tool_call>\n(.*)\n<\/tool_call>/)?.[1] ?? ''
    const parsed = ToolCalls.parse(
      `<tool_call>${example.replace('<tool name>', 'get_time')}</tool_call>`,
    )
    assert.strictEqual(parsed.toolCalls[0]?.name, 'get_time')
  })

  it('states a required choice with and without native support', () => {
    const native = ToolCalls.instructions({
      tools,
      toolChoice: 'required',
      nativeTools: true,
    })
    assert.include(native, 'must call at least one')
    assert.notInclude(native, '<tool_call>')
    const prompted = ToolCalls.instructions({
      tools,
      toolChoice: 'required',
      nativeTools: false,
    })
    assert.include(prompted, 'must call at least one')
    assert.include(prompted, '<tool_call>')
  })

  it('names the tool for a { tool } choice', () => {
    for (const nativeTools of [true, false]) {
      const text = ToolCalls.instructions({
        tools,
        toolChoice: { tool: 'get_time' },
        nativeTools,
      })
      assert.include(text, 'You must call the "get_time" tool')
    }
  })

  it('restricts the tools for a { oneOf } choice, requiring a call in required mode', () => {
    for (const nativeTools of [true, false]) {
      const auto = ToolCalls.instructions({
        tools,
        toolChoice: { oneOf: ['get_weather', 'get_time'] },
        nativeTools,
      })
      assert.include(
        auto,
        'Only these tools may be called: "get_weather", "get_time".',
      )
      assert.notInclude(auto, 'must call')
      const required = ToolCalls.instructions({
        tools,
        toolChoice: { mode: 'required', oneOf: ['get_time'] },
        nativeTools,
      })
      assert.include(required, 'Only these tools may be called: "get_time".')
      assert.include(required, 'You must call one of them')
    }
  })
})
