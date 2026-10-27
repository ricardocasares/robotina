import type { Response } from 'effect/ai'

import { assert, describe, it } from '@effect/vitest'

import type { FinishReason, GenerateEvent } from '../Protocol'
import * as Parts from './parts'

type Part = Response.StreamPartEncoded

// ---------------------------------------------------------------------------
// Fixtures: what real models write
// ---------------------------------------------------------------------------

/** Qwen3 with thinking: reasoning, a blank line, then the answer. */
const QWEN_THINKING = '<think>\nThe user greets me.\n</think>\n\nHello!'

/** Qwen3 with thinking disabled: an empty think block. */
const QWEN_EMPTY_THINK = '<think>\n\n</think>\n\nHello!'

/** Gemma: a channel that starts with the `thought` label. */
const GEMMA =
  '<|channel>thought\nTwo plus two is four.<channel|>The answer is 4.'

/** Gemma with nothing after the label. */
const GEMMA_EMPTY = '<|channel>thought\n<channel|>Done.'

/** Reasoning that begins with a letter the Gemma label also begins with. */
const THE_USER = '<think>the user wants a greeting</think>Hi'

/** Qwen: a sentence, then a call. */
const QWEN_CALL =
  'Checking.\n\n<tool_call>\n{"name": "weather", "arguments": {"city": "Paris"}}\n</tool_call>'

/** Llama 3: the whole reply is the call. */
const LLAMA_CALL = '{"name": "weather", "parameters": {"city": "Paris"}}'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const plain: Parts.AssemblerOptions = {
  mode: 'Text',
  interruptAfterToolCalls: false,
}
const tools: Parts.AssemblerOptions = {
  mode: 'ToolCalls',
  interruptAfterToolCalls: false,
}

const start: GenerateEvent = { _tag: 'Start', inputTokens: 7 }

const delta = (text: string): GenerateEvent => ({ _tag: 'TextDelta', text })

const end = (text: string, reason: FinishReason = 'stop'): GenerateEvent => ({
  _tag: 'Finish',
  reason,
  inputTokens: 7,
  outputTokens: 3,
  text,
})

/** Start, one delta per character (the worst case for held-back text), Finish. */
const characters = (
  text: string,
  reason: FinishReason = 'stop',
): ReadonlyArray<GenerateEvent> => [
  start,
  ...Array.from(text, delta),
  end(text, reason),
]

/** Start, the whole text as one delta, Finish. */
const whole = (
  text: string,
  reason: FinishReason = 'stop',
): ReadonlyArray<GenerateEvent> => [start, delta(text), end(text, reason)]

const run = (
  events: ReadonlyArray<GenerateEvent>,
  options: Parts.AssemblerOptions,
): ReadonlyArray<Part> => {
  let state = Parts.initial(options)
  const parts: Array<Part> = []
  for (const event of events) {
    const [next, emitted] = Parts.step(state, event)
    state = next
    parts.push(...emitted)
  }
  return parts
}

/** Merges neighbouring deltas of one part, so 1-character chunking does not show. */
const merged = (parts: ReadonlyArray<Part>): ReadonlyArray<Part> =>
  parts.reduce<Array<Part>>((acc, part) => {
    const last = acc.at(-1)
    if (
      last !== undefined &&
      last.type === part.type &&
      (part.type === 'text-delta' ||
        part.type === 'reasoning-delta' ||
        part.type === 'tool-params-delta') &&
      'delta' in last &&
      last.id === part.id
    ) {
      acc[acc.length - 1] = { ...part, delta: last.delta + part.delta }
    } else {
      acc.push(part)
    }
    return acc
  }, [])

const describePart = (part: Part): string => {
  switch (part.type) {
    case 'text-delta':
    case 'reasoning-delta':
    case 'tool-params-delta':
      return `${part.type}#${part.id}:${part.delta}`
    case 'tool-params-start':
      return `${part.type}#${part.id}:${part.name}`
    case 'tool-call':
      return `${part.type}#${part.id}:${part.name}(${JSON.stringify(part.params)})`
    case 'finish':
      return `finish:${part.reason}`
    case 'text-start':
    case 'text-end':
    case 'reasoning-start':
    case 'reasoning-end':
    case 'tool-params-end':
      return `${part.type}#${part.id}`
    default:
      return part.type
  }
}

const outline = (
  events: ReadonlyArray<GenerateEvent>,
  options: Parts.AssemblerOptions,
): ReadonlyArray<string> => merged(run(events, options)).map(describePart)

const finishOf = (parts: ReadonlyArray<Part>) =>
  parts.find(part => part.type === 'finish')

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('stripThoughtLabel', () => {
  it('drops the label at the start only', () => {
    assert.strictEqual(Parts.stripThoughtLabel('thought\nFour.'), 'Four.')
    assert.strictEqual(Parts.stripThoughtLabel('Four.'), 'Four.')
    assert.strictEqual(
      Parts.stripThoughtLabel('first\nthought\nsecond'),
      'first\nthought\nsecond',
    )
    assert.strictEqual(Parts.stripThoughtLabel('thought'), 'thought')
  })
})

describe('extractJson', () => {
  it('returns bare JSON unchanged', () => {
    assert.strictEqual(Parts.extractJson('{"a":1}'), '{"a":1}')
    assert.strictEqual(Parts.extractJson('[1,2]'), '[1,2]')
  })

  it('cuts the value out of a fence and of prose', () => {
    assert.strictEqual(Parts.extractJson('```json\n{"a": 1}\n```'), '{"a": 1}')
    assert.strictEqual(
      Parts.extractJson('Sure! Here it is: {"a": [1, 2]} Hope that helps.'),
      '{"a": [1, 2]}',
    )
  })

  it('ignores brackets and escaped quotes inside strings', () => {
    const value = '{"text": "a } and \\" and ] here", "n": 1}'
    assert.strictEqual(Parts.extractJson(`Answer: ${value}.`), value)
  })

  it('keeps nested values whole', () => {
    const value = '{"a": {"b": [{"c": 1}]}, "d": []}'
    assert.strictEqual(Parts.extractJson(`x ${value} y`), value)
  })

  it('skips spans that balance but are not JSON, and unbalanced openers', () => {
    assert.strictEqual(
      Parts.extractJson('Use {curly braces} like so: {"a": 1}'),
      '{"a": 1}',
    )
    assert.strictEqual(
      Parts.extractJson('An open { here, then [1, 2]'),
      '[1, 2]',
    )
  })

  it('does not reach into a malformed value for a nested one', () => {
    assert.strictEqual(
      Parts.extractJson('{\'a\': {"b": 1}}'),
      '{\'a\': {"b": 1}}',
    )
  })

  it('returns the trimmed text when there is no JSON', () => {
    assert.strictEqual(Parts.extractJson('  no json here \n'), 'no json here')
    assert.strictEqual(Parts.extractJson(''), '')
  })
})

describe('finishReason and usage', () => {
  it('maps the engine reason', () => {
    assert.strictEqual(Parts.finishReason('stop', 0), 'stop')
    assert.strictEqual(Parts.finishReason('stop-sequence', 0), 'stop')
    assert.strictEqual(Parts.finishReason('length', 0), 'length')
    assert.strictEqual(Parts.finishReason(undefined, 0), 'unknown')
  })

  it('prefers tool-calls whenever a call was parsed', () => {
    assert.strictEqual(Parts.finishReason('stop', 1), 'tool-calls')
    assert.strictEqual(Parts.finishReason('length', 2), 'tool-calls')
    assert.strictEqual(Parts.finishReason(undefined, 1), 'tool-calls')
  })

  it('leaves unknown counts out', () => {
    assert.deepStrictEqual(Parts.usage(3, 5), {
      inputTokens: { total: 3 },
      outputTokens: { total: 5 },
    })
    assert.deepStrictEqual(Parts.usage(3, undefined), {
      inputTokens: { total: 3 },
      outputTokens: {},
    })
  })
})

// ---------------------------------------------------------------------------
// A finished response
// ---------------------------------------------------------------------------

describe('interpret', () => {
  it('separates reasoning from the answer', () => {
    const result = Parts.interpret(QWEN_THINKING, { mode: 'Text' })
    assert.deepStrictEqual(result, {
      reasoning: ['\nThe user greets me.\n'],
      text: 'Hello!',
      toolCalls: [],
    })
  })

  it('strips Gemma label from every reasoning block', () => {
    const result = Parts.interpret(
      `${GEMMA}<|channel>thought\nAgain.<channel|>Fine.`,
      { mode: 'Text' },
    )
    assert.deepStrictEqual(result.reasoning, [
      'Two plus two is four.',
      'Again.',
    ])
    assert.strictEqual(result.text, 'The answer is 4.Fine.')
  })

  it('drops reasoning blocks that are empty once the label is gone', () => {
    assert.deepStrictEqual(
      Parts.interpret(GEMMA_EMPTY, { mode: 'Text' }).reasoning,
      [],
    )
    assert.deepStrictEqual(
      Parts.interpret(QWEN_EMPTY_THINK, { mode: 'Text' }),
      { reasoning: [], text: 'Hello!', toolCalls: [] },
    )
  })

  it('recovers tool calls in ToolCalls mode', () => {
    const result = Parts.interpret(`<think>hm</think>${QWEN_CALL}`, {
      mode: 'ToolCalls',
    })
    assert.deepStrictEqual(result.reasoning, ['hm'])
    assert.strictEqual(result.text, 'Checking.')
    assert.deepStrictEqual(
      result.toolCalls.map(call => [call.name, call.arguments]),
      [['weather', { city: 'Paris' }]],
    )
  })

  it('leaves call syntax alone in Text and Json modes', () => {
    for (const mode of ['Text', 'Json'] as const) {
      const result = Parts.interpret(LLAMA_CALL, { mode })
      assert.deepStrictEqual(result.toolCalls, [])
      assert.strictEqual(result.text, LLAMA_CALL)
    }
  })

  it('cuts the JSON value out of the answer in Json mode', () => {
    const result = Parts.interpret(
      '<think>plan</think>```json\n{"city": "Paris"}\n```',
      { mode: 'Json' },
    )
    assert.strictEqual(result.text, '{"city": "Paris"}')
    assert.deepStrictEqual(result.reasoning, ['plan'])
  })

  it('treats a whitespace-only answer as empty', () => {
    assert.strictEqual(
      Parts.interpret('<think>x</think>\n', { mode: 'Text' }).text,
      '',
    )
    assert.strictEqual(Parts.interpret(' \n ', { mode: 'ToolCalls' }).text, '')
  })

  it('honours custom delimiters', () => {
    const result = Parts.interpret('[[idea]]Answer', {
      mode: 'Text',
      delimiters: [{ open: '[[', close: ']]' }],
    })
    assert.deepStrictEqual(result.reasoning, ['idea'])
    assert.strictEqual(result.text, 'Answer')
  })
})

// ---------------------------------------------------------------------------
// A streamed response
// ---------------------------------------------------------------------------

describe('assembler: text', () => {
  it('opens one text part and closes it before finish', () => {
    assert.deepStrictEqual(outline(characters('Hi!'), plain), [
      'text-start#0',
      'text-delta#0:Hi!',
      'text-end#0',
      'finish:stop',
    ])
  })

  it('reports the token counts of the engine', () => {
    assert.deepStrictEqual(finishOf(run(whole('Hi'), plain)), {
      type: 'finish',
      reason: 'stop',
      usage: { inputTokens: { total: 7 }, outputTokens: { total: 3 } },
    })
  })

  it('maps the length and stop-sequence reasons', () => {
    const reasons = (reason: FinishReason) => {
      const part = finishOf(run(whole('x', reason), plain))
      return part?.type === 'finish' ? part.reason : undefined
    }
    assert.strictEqual(reasons('length'), 'length')
    assert.strictEqual(reasons('stop-sequence'), 'stop')
    assert.strictEqual(reasons('stop'), 'stop')
  })

  it('emits nothing for an empty response but finish', () => {
    assert.deepStrictEqual(outline([start, end('')], plain), ['finish:stop'])
  })

  it('does not look for tool calls in Text or Json mode', () => {
    for (const mode of ['Text', 'Json'] as const) {
      assert.deepStrictEqual(
        outline(whole(QWEN_CALL), { mode, interruptAfterToolCalls: false }),
        [
          'text-start#0',
          `text-delta#0:${QWEN_CALL}`,
          'text-end#0',
          'finish:stop',
        ],
      )
    }
  })
})

describe('assembler: reasoning', () => {
  it('streams reasoning then text, one part each', () => {
    assert.deepStrictEqual(outline(characters(QWEN_THINKING), plain), [
      'reasoning-start#0',
      'reasoning-delta#0:\nThe user greets me.\n',
      'reasoning-end#0',
      'text-start#1',
      'text-delta#1:Hello!',
      'text-end#1',
      'finish:stop',
    ])
  })

  it('chunks the same way whole or one character at a time', () => {
    assert.deepStrictEqual(
      outline(whole(QWEN_THINKING), plain),
      outline(characters(QWEN_THINKING), plain),
    )
  })

  it('strips the Gemma label, even when it arrives in pieces', () => {
    const expected = [
      'reasoning-start#0',
      'reasoning-delta#0:Two plus two is four.',
      'reasoning-end#0',
      'text-start#1',
      'text-delta#1:The answer is 4.',
      'text-end#1',
      'finish:stop',
    ]
    assert.deepStrictEqual(outline(characters(GEMMA), plain), expected)
    assert.deepStrictEqual(outline(whole(GEMMA), plain), expected)
  })

  it('shows reasoning that merely starts like the label', () => {
    assert.deepStrictEqual(outline(characters(THE_USER), plain), [
      'reasoning-start#0',
      'reasoning-delta#0:the user wants a greeting',
      'reasoning-end#0',
      'text-start#1',
      'text-delta#1:Hi',
      'text-end#1',
      'finish:stop',
    ])
  })

  it('releases a label prefix when the block ends early', () => {
    assert.deepStrictEqual(
      outline(characters('<think>thou</think>Ok'), plain).slice(0, 3),
      ['reasoning-start#0', 'reasoning-delta#0:thou', 'reasoning-end#0'],
    )
  })

  it('opens no reasoning part for an empty block', () => {
    const expected = [
      'text-start#0',
      'text-delta#0:Hello!',
      'text-end#0',
      'finish:stop',
    ]
    assert.deepStrictEqual(
      outline(characters(QWEN_EMPTY_THINK), plain),
      expected,
    )
    assert.deepStrictEqual(outline(characters(GEMMA_EMPTY), plain), [
      'text-start#0',
      'text-delta#0:Done.',
      'text-end#0',
      'finish:stop',
    ])
  })

  it('closes a reasoning block cut off by the token limit', () => {
    assert.deepStrictEqual(
      outline(characters('<think>still think', 'length'), plain),
      [
        'reasoning-start#0',
        'reasoning-delta#0:still think',
        'reasoning-end#0',
        'finish:length',
      ],
    )
  })

  it('uses custom delimiters', () => {
    const options = { ...plain, delimiters: [{ open: '[[', close: ']]' }] }
    assert.deepStrictEqual(outline(characters('[[idea]]Answer'), options), [
      'reasoning-start#0',
      'reasoning-delta#0:idea',
      'reasoning-end#0',
      'text-start#1',
      'text-delta#1:Answer',
      'text-end#1',
      'finish:stop',
    ])
  })
})

describe('assembler: tool calls', () => {
  const call = (id: string, text: string) => [
    `tool-params-start#${id}:weather`,
    `tool-params-delta#${id}:{"city":"Paris"}`,
    `tool-params-end#${id}`,
    `tool-call#${id}:weather({"city":"Paris"})`,
    text,
  ]

  it('closes the text, emits the call parts, finishes with tool-calls', () => {
    const expected = [
      'text-start#0',
      'text-delta#0:Checking.\n\n',
      'text-end#0',
      ...call('1', 'finish:tool-calls'),
    ]
    assert.deepStrictEqual(outline(characters(QWEN_CALL), tools), expected)
    assert.deepStrictEqual(outline(whole(QWEN_CALL), tools), expected)
  })

  it('marks the call parts as framework-executed', () => {
    const parts = run(whole(QWEN_CALL), tools)
    const flags = parts.flatMap(part =>
      part.type === 'tool-call' || part.type === 'tool-params-start'
        ? [part.providerExecuted]
        : [],
    )
    assert.deepStrictEqual(flags, [false, false])
  })

  it('opens a new text part for the text after a call', () => {
    const text = `${QWEN_CALL}\nDone.`
    assert.deepStrictEqual(outline(characters(text), tools), [
      'text-start#0',
      'text-delta#0:Checking.\n\n',
      'text-end#0',
      ...call('1', 'text-start#2'),
      'text-delta#2:\nDone.',
      'text-end#2',
      'finish:tool-calls',
    ])
  })

  it('numbers parallel calls apart', () => {
    const text =
      '<tool_call>{"name": "weather", "arguments": {"city": "Paris"}}</tool_call><tool_call>{"name": "weather", "arguments": {"city": "Paris"}}</tool_call>'
    const ids = run(whole(text), tools).flatMap(part =>
      part.type === 'tool-call' ? [part.id] : [],
    )
    assert.deepStrictEqual(ids, ['0', '1'])
  })

  it('emits a call written as the whole reply only when the reply ends', () => {
    const events = characters(LLAMA_CALL)
    const beforeFinish = run(events.slice(0, -1), tools)
    assert.deepStrictEqual(beforeFinish, [])
    assert.deepStrictEqual(
      outline(events, tools),
      call('0', 'finish:tool-calls'),
    )
  })

  it('releases a held-back marker prefix as text at the end', () => {
    assert.deepStrictEqual(outline(characters('Use a <tool_'), tools), [
      'text-start#0',
      'text-delta#0:Use a <tool_',
      'text-end#0',
      'finish:stop',
    ])
  })

  it('reads a call inside the answer after reasoning', () => {
    assert.deepStrictEqual(
      outline(characters(`<think>need it</think>${QWEN_CALL}`), tools).slice(
        0,
        7,
      ),
      [
        'reasoning-start#0',
        'reasoning-delta#0:need it',
        'reasoning-end#0',
        'text-start#1',
        'text-delta#1:Checking.\n\n',
        'text-end#1',
        'tool-params-start#2:weather',
      ],
    )
  })

  it('keeps tool-call syntax inside reasoning as reasoning', () => {
    const text = '<think><tool_call>{"name": "x"}</tool_call></think>Hi'
    const names = run(characters(text), tools).flatMap(part =>
      part.type === 'tool-call' ? [part.name] : [],
    )
    assert.deepStrictEqual(names, [])
  })
})

describe('assembler: interruptAfterToolCalls', () => {
  const interrupting: Parts.AssemblerOptions = {
    mode: 'ToolCalls',
    interruptAfterToolCalls: true,
  }
  const text = `${QWEN_CALL}\nSecond thoughts.`

  it('finishes at the delta that completes the call and ignores the rest', () => {
    const parts = merged(run(characters(text), interrupting)).map(describePart)
    assert.deepStrictEqual(parts, [
      'text-start#0',
      'text-delta#0:Checking.\n\n',
      'text-end#0',
      'tool-params-start#1:weather',
      'tool-params-delta#1:{"city":"Paris"}',
      'tool-params-end#1',
      'tool-call#1:weather({"city":"Paris"})',
      'finish:tool-calls',
    ])
  })

  it('stops at finish, so a stream cut there never sees the later events', () => {
    const events = characters(text)
    let state = Parts.initial(interrupting)
    let finished = -1
    events.forEach((event, index) => {
      const [next, emitted] = Parts.step(state, event)
      state = next
      if (finished === -1 && emitted.some(part => part.type === 'finish')) {
        finished = index
      }
    })
    const callEnd = text.indexOf('</tool_call>') + '</tool_call>'.length
    assert.strictEqual(finished, callEnd)
    assert.isBelow(finished, events.length - 1)
  })

  it('reports the prompt tokens and leaves the output tokens out', () => {
    const part = finishOf(run(characters(text), interrupting))
    assert.deepStrictEqual(part?.type === 'finish' ? part.usage : undefined, {
      inputTokens: { total: 7 },
      outputTokens: {},
    })
  })

  it('emits every call of the delta that completed the first', () => {
    const both =
      '<tool_call>[{"name": "weather", "arguments": {"city": "Paris"}}, {"name": "time", "arguments": {}}]</tool_call>'
    const names = run(whole(`${both}tail`), interrupting).flatMap(part =>
      part.type === 'tool-call' ? [part.name] : [],
    )
    assert.deepStrictEqual(names, ['weather', 'time'])
  })

  it('ignores a Finish event that arrives after the interruption', () => {
    let state = Parts.initial(interrupting)
    for (const event of characters(text).slice(0, -1)) {
      state = Parts.step(state, event)[0]
    }
    assert.deepStrictEqual(Parts.step(state, end(text))[1], [])
  })

  it('does nothing when no call appears', () => {
    assert.deepStrictEqual(outline(characters('Just text.'), interrupting), [
      'text-start#0',
      'text-delta#0:Just text.',
      'text-end#0',
      'finish:stop',
    ])
  })
})

describe('assembler: finish without engine numbers', () => {
  it('closes the open part and finishes as unknown', () => {
    let state = Parts.initial(plain)
    state = Parts.step(state, start)[0]
    state = Parts.step(state, delta('partial'))[0]
    assert.deepStrictEqual(
      Parts.finish(state, undefined)[1].map(describePart),
      ['text-end#0', 'finish:unknown'],
    )
  })

  it('finishing twice adds nothing the second time', () => {
    let state = Parts.initial(plain)
    for (const event of whole('Hi')) state = Parts.step(state, event)[0]
    assert.deepStrictEqual(Parts.finish(state, undefined)[1], [])
  })
})
