import { Effect, Option, Result, Schema } from 'effect'
import { Tool } from 'effect/ai'
import type { LanguageModel } from 'effect/ai'

import type { ToolDefinition } from './Protocol'
import { transformersError } from './TransformersError'
import type { TransformersError } from './TransformersError'
import { firstMarker, partialMarkerLength } from './internal/markers'

/**
 * Tool calling for models that run in the browser. Models do not return tool
 * calls as structured data: they write them into the generated text in the
 * convention of their chat template. This module renders `effect/ai` tools
 * into the definitions the chat template takes (`toDefinitions`), teaches
 * models without template support how to call them (`instructions`), and
 * recovers the calls from the output, either from a finished response
 * (`parse`) or incrementally from a stream (`emptyState`, `push`, `flush`).
 *
 * The recognised syntaxes are:
 *
 * - `<tool_call>{…}</tool_call>` with one call object or an array of them
 *   (Qwen, SmolLM2, Hermes, Gemma);
 * - `<|tool_call_start|>…<|tool_call_end|>` holding JSON or the Python-style
 *   `[name(a=1, b="x")]` (LFM2);
 * - ` ```tool_call ` and ` ```json ` fences holding call objects;
 * - `<|tool_call>call:name{key:<|"|>text<|"|>,n:1}<tool_call|>` with bare
 *   keys and strings wrapped in the `<|"|>` quote token (Gemma 4);
 * - `[TOOL_CALLS][{…}]` (Mistral);
 * - a whole response that is one call object or an array of them (Llama 3.x).
 *
 * A call object has a `name` and its `arguments` (or `parameters`). Every
 * function here is total: output that does not parse as a call stays text.
 *
 * @module
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** A tool call recovered from model output. */
export interface ParsedToolCall {
  readonly name: string
  /** Decoded arguments object; `{}` when the model gave none. */
  readonly arguments: unknown
  /**
   * The exact text that produced this call, so it can be removed from the
   * output. When one block holds several calls (an array, or several Python
   * calls), the first carries the whole block and the others are empty.
   */
  readonly raw: string
}

/** What a stretch of output holds once its tool calls are separated from the text. */
export interface Parsed {
  /**
   * The output without the calls. `parse` collapses the blank lines around
   * every removed call and trims the result; the streaming `push` and `flush`
   * return the text verbatim so that no character is ever lost.
   */
  readonly text: string
  readonly toolCalls: ReadonlyArray<ParsedToolCall>
}

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

const isJson = Schema.is(Schema.Json)

const unsupported = (detail: string): TransformersError =>
  transformersError('UnsupportedInput', { detail })

const toDefinition = (
  tool: Tool.Any,
): Effect.Effect<ToolDefinition, TransformersError> => {
  if (Tool.isProviderDefined(tool)) {
    return Effect.fail(
      unsupported(
        `The provider-defined tool "${tool.name}" cannot run in the browser; only tools described by a schema are supported`,
      ),
    )
  }
  const parameters = Tool.getJsonSchema(tool)
  if (!isJson(parameters)) {
    return Effect.fail(
      unsupported(
        `The parameters of the "${tool.name}" tool do not form a JSON Schema`,
      ),
    )
  }
  const description = Tool.getDescription(tool)
  return Effect.succeed({
    name: tool.name,
    ...(description === undefined ? {} : { description }),
    parameters,
  })
}

/**
 * Converts `effect/ai` tools into the JSON Schema definitions the chat
 * template and `instructions` work with, using `Tool.getJsonSchema` and
 * `Tool.getDescription`. Provider-defined tools (web search and the like) run
 * on a provider's servers, which do not exist here, so they fail with
 * `UnsupportedInput`.
 */
export const toDefinitions = Effect.fn('ToolCalls.toDefinitions')(function* (
  tools: ReadonlyArray<Tool.Any>,
): Effect.fn.Return<ReadonlyArray<ToolDefinition>, TransformersError> {
  return yield* Effect.forEach(tools, toDefinition)
})

// ---------------------------------------------------------------------------
// Call objects
// ---------------------------------------------------------------------------

interface CallValue {
  readonly name: string
  readonly arguments: unknown
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseJson = (text: string): Option.Option<unknown> =>
  Result.getSuccess(
    Result.try({ try: (): unknown => JSON.parse(text), catch: () => text }),
  )

/** Arguments arrive as an object, or as JSON text that is decoded when it parses. */
const normaliseArguments = (value: unknown): unknown => {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'string') return value
  const parsed = parseJson(value)
  if (Option.isNone(parsed)) return value
  return parsed.value === null ? {} : parsed.value
}

const toCall = (item: unknown, strict: boolean): CallValue | undefined => {
  if (!isRecord(item)) return undefined
  const { name } = item
  if (typeof name !== 'string' || name === '') return undefined
  const present = 'arguments' in item || 'parameters' in item
  if (strict && !present) return undefined
  return {
    name,
    arguments: normaliseArguments(item.arguments ?? item.parameters),
  }
}

/** One call object or a non-empty array of them; `undefined` unless every item is a call. */
const callsFromValue = (
  value: unknown,
  strict: boolean,
): ReadonlyArray<CallValue> | undefined => {
  const items: ReadonlyArray<unknown> = Array.isArray(value) ? value : [value]
  const calls = items.map(item => toCall(item, strict))
  const valid = calls.flatMap(call => (call === undefined ? [] : [call]))
  return valid.length > 0 && valid.length === calls.length ? valid : undefined
}

/** One JSON value per line, as models sometimes write several calls in one block. */
const callsFromLines = (
  text: string,
  strict: boolean,
): ReadonlyArray<CallValue> | undefined => {
  const lines = text.split('\n').filter(line => line.trim() !== '')
  if (lines.length < 2) return undefined
  const groups = lines.map(line =>
    Option.getOrUndefined(
      Option.map(parseJson(line.trim()), value =>
        callsFromValue(value, strict),
      ),
    ),
  )
  const calls = groups.flatMap(group => (group === undefined ? [] : group))
  return groups.every(group => group !== undefined) ? calls : undefined
}

// ---------------------------------------------------------------------------
// Python-style calls: [name(a=1, b="x")]
// ---------------------------------------------------------------------------

/** A parsed value and the index of the first character after it. */
type Step<A> = readonly [value: A, next: number]

const skipSpace = (text: string, from: number): number => {
  let index = from
  while (index < text.length && /\s/.test(text.charAt(index))) index++
  return index
}

/** Matches `pattern` (sticky) at `index`. */
const matchAt = (
  pattern: RegExp,
  text: string,
  index: number,
): string | undefined => {
  pattern.lastIndex = index
  return pattern.exec(text)?.[0]
}

const identifier = /[A-Za-z_][\w.-]*/y
const keyword = /[A-Za-z_]\w*/y
const number = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y

const escapes: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  '\\': '\\',
  '"': '"',
  "'": "'",
}

/**
 * Models rarely escape apostrophes, so `'What's up?'` is common. A single
 * quote closes its string only when the next meaningful character is
 * structural (or the input ends); otherwise it is a literal apostrophe.
 */
const closesQuote = (text: string, index: number, quote: string): boolean => {
  if (quote === '"') return true
  const next = text.charAt(skipSpace(text, index + 1))
  return next === '' || ',:})]'.includes(next)
}

const readString = (text: string, start: number): Step<string> | undefined => {
  const quote = text.charAt(start)
  let value = ''
  let index = start + 1
  while (index < text.length) {
    const char = text.charAt(index)
    if (char === '\\') {
      const next = text.charAt(index + 1)
      if (next === '') return undefined
      const hex = next === 'u' ? text.slice(index + 2, index + 6) : ''
      if (/^[0-9a-fA-F]{4}$/.test(hex)) {
        value += String.fromCharCode(Number.parseInt(hex, 16))
        index += 6
      } else {
        value += escapes[next] ?? `\\${next}`
        index += 2
      }
    } else if (char === quote && closesQuote(text, index, quote)) {
      return [value, index + 1]
    } else {
      value += char
      index++
    }
  }
  return undefined
}

/** Items separated by commas up to `close`, each read by `readItem`; a trailing comma is allowed. */
const readSequence = <A>(
  text: string,
  start: number,
  close: string,
  readItem: (text: string, index: number) => Step<A> | undefined,
): Step<ReadonlyArray<A>> | undefined => {
  const items: Array<A> = []
  let index = skipSpace(text, start)
  while (text.charAt(index) !== close) {
    const item = readItem(text, index)
    if (item === undefined) return undefined
    items.push(item[0])
    index = skipSpace(text, item[1])
    if (text.charAt(index) === ',') index = skipSpace(text, index + 1)
    else if (text.charAt(index) !== close) return undefined
  }
  return [items, index + 1]
}

const readEntry = (
  text: string,
  start: number,
): Step<readonly [string, unknown]> | undefined => {
  const key = readValue(text, start)
  if (key === undefined) return undefined
  const colon = skipSpace(text, key[1])
  if (text.charAt(colon) !== ':') return undefined
  const value = readValue(text, colon + 1)
  return value === undefined
    ? undefined
    : [[String(key[0]), value[0]], value[1]]
}

const literals: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  ['True', true],
  ['False', false],
  ['None', null],
  ['true', true],
  ['false', false],
  ['null', null],
])

/** A Python literal: string, number, `True`/`False`/`None`, list, tuple, dict, or a bare word. */
const readValue = (text: string, from: number): Step<unknown> | undefined => {
  const start = skipSpace(text, from)
  const char = text.charAt(start)
  if (char === '"' || char === "'") return readString(text, start)
  if (char === '[') return readSequence(text, start + 1, ']', readValue)
  if (char === '(') return readSequence(text, start + 1, ')', readValue)
  if (char === '{') {
    const entries = readSequence(text, start + 1, '}', readEntry)
    return entries === undefined
      ? undefined
      : [Object.fromEntries(entries[0]), entries[1]]
  }
  const numeric = matchAt(number, text, start)
  if (numeric !== undefined) return [Number(numeric), start + numeric.length]
  const word = matchAt(identifier, text, start)
  if (word === undefined) return undefined
  return [literals.has(word) ? literals.get(word) : word, start + word.length]
}

/** `key=value` */
const readArgument = (
  text: string,
  start: number,
): Step<readonly [string, unknown]> | undefined => {
  const key = matchAt(keyword, text, start)
  if (key === undefined) return undefined
  const equals = skipSpace(text, start + key.length)
  if (text.charAt(equals) !== '=' || text.charAt(equals + 1) === '=') {
    return undefined
  }
  const value = readValue(text, equals + 1)
  return value === undefined ? undefined : [[key, value[0]], value[1]]
}

/** `name(key=value, …)` */
const readCall = (text: string, start: number): Step<CallValue> | undefined => {
  const name = matchAt(identifier, text, start)
  if (name === undefined) return undefined
  const open = skipSpace(text, start + name.length)
  if (text.charAt(open) !== '(') return undefined
  const args = readSequence(text, open + 1, ')', readArgument)
  return args === undefined
    ? undefined
    : [{ name, arguments: Object.fromEntries(args[0]) }, args[1]]
}

/**
 * Parses `[f(a=1), g(b="x")]`, or the same without the brackets. Positional
 * arguments and anything after the calls make the whole text unparseable.
 */
const parsePythonCalls = (
  text: string,
): ReadonlyArray<CallValue> | undefined => {
  const bracketed = text.startsWith('[')
  const close = bracketed ? ']' : ''
  const calls: Array<CallValue> = []
  let index = skipSpace(text, bracketed ? 1 : 0)
  while (index < text.length && text.charAt(index) !== close) {
    const call = readCall(text, index)
    if (call === undefined) return undefined
    calls.push(call[0])
    index = skipSpace(text, call[1])
    if (text.charAt(index) === ',') index = skipSpace(text, index + 1)
    else if (index < text.length && text.charAt(index) !== close)
      return undefined
  }
  if (bracketed) {
    if (text.charAt(index) !== ']') return undefined
    index = skipSpace(text, index + 1)
  }
  return index === text.length && calls.length > 0 ? calls : undefined
}

// ---------------------------------------------------------------------------
// Gemma 4 calls: call:name{key:<|"|>text<|"|>,n:1}
// ---------------------------------------------------------------------------

/** Gemma 4 wraps every string argument in this token and does not escape its content. */
const quoteToken = '<|"|>'

/** A bare key, or the text of a bare value: everything up to a separator. */
const bareKey = /[^\s:,{}[\]]+/y
const bareValue = /[^\s,}\]]+/y
const numberLiteral = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const bareWord = /^[A-Za-z_][\w.-]*$/

/** A string between two quote tokens, taken verbatim. */
const readQuoted = (text: string, start: number): Step<string> | undefined => {
  if (!text.startsWith(quoteToken, start)) return undefined
  const from = start + quoteToken.length
  const end = text.indexOf(quoteToken, from)
  return end === -1
    ? undefined
    : [text.slice(from, end), end + quoteToken.length]
}

/** A string, mapping, list, number, boolean or `null` as the Gemma 4 chat template renders them. */
const readGemmaValue = (
  text: string,
  from: number,
): Step<unknown> | undefined => {
  const start = skipSpace(text, from)
  const quoted = readQuoted(text, start)
  if (quoted !== undefined) return quoted
  const char = text.charAt(start)
  if (char === '[') return readSequence(text, start + 1, ']', readGemmaValue)
  if (char === '{') {
    const entries = readSequence(text, start + 1, '}', readGemmaEntry)
    return entries === undefined
      ? undefined
      : [Object.fromEntries(entries[0]), entries[1]]
  }
  const token = matchAt(bareValue, text, start)
  if (token === undefined) return undefined
  const next = start + token.length
  if (literals.has(token)) return [literals.get(token), next]
  if (numberLiteral.test(token)) return [Number(token), next]
  return bareWord.test(token) ? [token, next] : undefined
}

/** `key:value`, the key bare or in quote tokens. */
const readGemmaEntry = (
  text: string,
  from: number,
): Step<readonly [string, unknown]> | undefined => {
  const start = skipSpace(text, from)
  const quoted = readQuoted(text, start)
  const bare = quoted === undefined ? matchAt(bareKey, text, start) : undefined
  const key: Step<string> | undefined =
    quoted ?? (bare === undefined ? undefined : [bare, start + bare.length])
  if (key === undefined) return undefined
  const colon = skipSpace(text, key[1])
  if (text.charAt(colon) !== ':') return undefined
  const value = readGemmaValue(text, colon + 1)
  return value === undefined ? undefined : [[key[0], value[0]], value[1]]
}

/** The body of a `<|tool_call>…<tool_call|>` block: `call:name{…}` and nothing else. */
const parseGemmaCall = (text: string): ReadonlyArray<CallValue> | undefined => {
  if (!text.startsWith('call:')) return undefined
  const name = matchAt(identifier, text, 'call:'.length)
  if (name === undefined) return undefined
  const open = 'call:'.length + name.length
  if (text.charAt(open) !== '{') return undefined
  const args = readSequence(text, open + 1, '}', readGemmaEntry)
  if (args === undefined || skipSpace(text, args[1]) !== text.length) {
    return undefined
  }
  return [{ name, arguments: Object.fromEntries(args[0]) }]
}

// ---------------------------------------------------------------------------
// Syntaxes: where a block of calls starts and ends
// ---------------------------------------------------------------------------

interface Syntax {
  readonly start: string
  /**
   * How the block ends. `Delimited`: at the first `end`. `Fenced`: like
   * `Delimited`, but the start is a markdown fence whose language tag must end
   * right after `start`. `Array`: at the bracket matching the `[` that follows
   * the start.
   */
  readonly shape: 'Delimited' | 'Fenced' | 'Array'
  readonly end: string
  /**
   * What the block holds. `Json`: call objects (or Python-style calls in a
   * delimited block). `Gemma`: one `call:name{key:value,…}`.
   */
  readonly body: 'Json' | 'Gemma'
  /**
   * Whether a call object must carry `arguments` or `parameters`. JSON fences
   * hold ordinary data far more often than calls, so they need the proof.
   */
  readonly strict: boolean
}

const syntaxes: ReadonlyArray<Syntax> = [
  {
    start: '<tool_call>',
    shape: 'Delimited',
    end: '</tool_call>',
    body: 'Json',
    strict: false,
  },
  {
    start: '<|tool_call_start|>',
    shape: 'Delimited',
    end: '<|tool_call_end|>',
    body: 'Json',
    strict: false,
  },
  {
    start: '<|tool_call>',
    shape: 'Delimited',
    end: '<tool_call|>',
    body: 'Gemma',
    strict: false,
  },
  {
    start: '```tool_call',
    shape: 'Fenced',
    end: '```',
    body: 'Json',
    strict: false,
  },
  {
    start: '```tool-call',
    shape: 'Fenced',
    end: '```',
    body: 'Json',
    strict: false,
  },
  {
    start: '```json',
    shape: 'Fenced',
    end: '```',
    body: 'Json',
    strict: true,
  },
  {
    start: '[TOOL_CALLS]',
    shape: 'Array',
    end: '',
    body: 'Json',
    strict: false,
  },
]

const starts: ReadonlyArray<string> = syntaxes.map(syntax => syntax.start)

const syntaxFor = (start: string | undefined): Syntax | undefined =>
  syntaxes.find(syntax => syntax.start === start)

/** How far a block that begins at the start of the data has got. */
type Scan =
  | { readonly _tag: 'Incomplete' }
  | { readonly _tag: 'Invalid' }
  | {
      readonly _tag: 'Complete'
      /** Index after the block's last character. */
      readonly end: number
      readonly body: string
    }

const incomplete: Scan = { _tag: 'Incomplete' }
const invalid: Scan = { _tag: 'Invalid' }

const scanDelimited = (syntax: Syntax, data: string): Scan => {
  const from = syntax.start.length
  const index = data.indexOf(syntax.end, from)
  return index === -1
    ? incomplete
    : {
        _tag: 'Complete',
        end: index + syntax.end.length,
        body: data.slice(from, index),
      }
}

/** Index of the `]` that closes the `[` at `open`, skipping over JSON strings; `-1` while open. */
const matchingBracket = (data: string, open: number): number => {
  let depth = 0
  let inString = false
  for (let index = open; index < data.length; index++) {
    const char = data.charAt(index)
    if (inString) {
      if (char === '\\') index++
      else if (char === '"') inString = false
    } else if (char === '"') {
      inString = true
    } else if (char === '[') {
      depth++
    } else if (char === ']' && --depth === 0) {
      return index
    }
  }
  return -1
}

const scanArray = (syntax: Syntax, data: string): Scan => {
  const open = skipSpace(data, syntax.start.length)
  if (open >= data.length) return incomplete
  if (data.charAt(open) !== '[') return invalid
  const close = matchingBracket(data, open)
  return close === -1
    ? incomplete
    : { _tag: 'Complete', end: close + 1, body: data.slice(open, close + 1) }
}

const scanBlock = (syntax: Syntax, data: string): Scan => {
  switch (syntax.shape) {
    case 'Delimited':
      return scanDelimited(syntax, data)
    case 'Fenced': {
      const next = data.charAt(syntax.start.length)
      if (next === '') return incomplete
      return /[\w-]/.test(next) ? invalid : scanDelimited(syntax, data)
    }
    case 'Array':
      return scanArray(syntax, data)
  }
}

/** The part of an unfinished block after its start (and the whitespace before an array). */
const unfinishedBody = (syntax: Syntax, data: string): string =>
  data.slice(
    syntax.shape === 'Array'
      ? skipSpace(data, syntax.start.length)
      : syntax.start.length,
  )

const parseBody = (
  syntax: Syntax,
  body: string,
): ReadonlyArray<CallValue> | undefined => {
  const text = body.trim()
  if (text === '') return undefined
  if (syntax.body === 'Gemma') return parseGemmaCall(text)
  const json = parseJson(text)
  if (Option.isSome(json)) return callsFromValue(json.value, syntax.strict)
  return (
    (syntax.shape === 'Delimited' ? parsePythonCalls(text) : undefined) ??
    callsFromLines(text, syntax.strict)
  )
}

// ---------------------------------------------------------------------------
// A response that is nothing but a call (Llama 3.x)
// ---------------------------------------------------------------------------

type JsonScan =
  | { readonly _tag: 'Prefix' }
  | { readonly _tag: 'Invalid' }
  | { readonly _tag: 'Complete'; readonly end: number }

/** Characters that may follow an opening `[` or `{` in JSON. */
const afterOpener: Readonly<Record<string, string>> = {
  '[': '"-[{]0123456789tfn',
  '{': '"}',
}

/** Characters of a bare JSON token: a number, `true`, `false` or `null`. */
const tokenChar = /[A-Za-z0-9.+-]/

const completeToken = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)$/
const tokenPrefix = /^-?\d*(?:\.\d*)?(?:[eE][+-]?\d*)?$/

/** Whether `token`, cut off at the end of the text, may still become a JSON token. */
const mayBecomeToken = (token: string): boolean =>
  ['true', 'false', 'null'].some(word => word.startsWith(token)) ||
  tokenPrefix.test(token)

/**
 * Tells whether `text`, which starts with `{` or `[`, is the beginning of a
 * JSON value, a complete one or neither. It tracks nesting, strings and bare
 * tokens and checks the first token after every opener, which is enough to
 * reject prose such as `[Note] …` or `[this is …` at once while valid-looking
 * data keeps being a `Prefix`.
 */
const scanJson = (text: string): JsonScan => {
  let depth = 0
  let inString = false
  let opener: string | undefined
  let token = ''
  for (let index = 0; index < text.length; index++) {
    const char = text.charAt(index)
    if (inString) {
      if (char === '\\') index++
      else if (char === '"') inString = false
      continue
    }
    if (tokenChar.test(char)) {
      token += char
    } else if (token !== '') {
      if (!completeToken.test(token)) return { _tag: 'Invalid' }
      token = ''
    }
    if (/\s/.test(char)) continue
    if (opener !== undefined && !(afterOpener[opener] ?? '').includes(char)) {
      return { _tag: 'Invalid' }
    }
    opener = undefined
    if (char === '"') {
      inString = true
    } else if (char === '{' || char === '[') {
      depth++
      opener = char
    } else if ((char === '}' || char === ']') && --depth === 0) {
      return { _tag: 'Complete', end: index + 1 }
    }
  }
  return token === '' || mayBecomeToken(token)
    ? { _tag: 'Prefix' }
    : { _tag: 'Invalid' }
}

type Verdict =
  | { readonly _tag: 'Hold' }
  | { readonly _tag: 'Text' }
  | { readonly _tag: 'Calls'; readonly calls: ReadonlyArray<CallValue> }

const hold: Verdict = { _tag: 'Hold' }
const plainText: Verdict = { _tag: 'Text' }

/** Whether `data`, the whole response so far, is (or may still become) a lone call. */
const judgeWholeResponse = (data: string): Verdict => {
  const candidate = data.trimStart()
  const scan = scanJson(candidate)
  if (scan._tag === 'Prefix') return hold
  if (scan._tag === 'Invalid') return plainText
  if (candidate.slice(scan.end).trim() !== '') return plainText
  const value = parseJson(candidate.slice(0, scan.end))
  const calls = Option.isSome(value)
    ? callsFromValue(value.value, true)
    : undefined
  return calls === undefined ? plainText : { _tag: 'Calls', calls }
}

// ---------------------------------------------------------------------------
// The detector
// ---------------------------------------------------------------------------

/**
 * The streaming detector's state. It is plain data: keep it between chunks and
 * pass it back to `push`; never read its fields.
 */
export interface DetectorState {
  /**
   * Where the output stands. `Start`: only whitespace so far. `Json`: the
   * output so far could be a lone JSON call, so it is withheld until that is
   * settled. `Free`: ordinary text, scanned for blocks.
   */
  readonly phase: 'Start' | 'Json' | 'Free'
  /**
   * Text withheld from the output: the whitespace of `Start`, the candidate of
   * `Json`, the open block from its start marker, or a tail that may become a
   * marker.
   */
  readonly pending: string
  /** Start marker of the block being buffered, `undefined` outside blocks. */
  readonly block: string | undefined
}

/** The state before any output. */
export const emptyState: DetectorState = {
  phase: 'Start',
  pending: '',
  block: undefined,
}

type Emission =
  | { readonly _tag: 'Text'; readonly text: string }
  | { readonly _tag: 'Calls'; readonly calls: ReadonlyArray<ParsedToolCall> }

interface Run {
  readonly state: DetectorState
  readonly emissions: ReadonlyArray<Emission>
}

const emitText = (out: Array<Emission>, text: string): void => {
  if (text === '') return
  const last = out.at(-1)
  if (last?._tag === 'Text') {
    out[out.length - 1] = { _tag: 'Text', text: last.text + text }
  } else {
    out.push({ _tag: 'Text', text })
  }
}

/** Emits `calls` as produced by `raw`, or `raw` itself as text when nothing parsed. */
const emitCalls = (
  out: Array<Emission>,
  raw: string,
  calls: ReadonlyArray<CallValue> | undefined,
): void => {
  if (calls === undefined) return emitText(out, raw)
  out.push({
    _tag: 'Calls',
    calls: calls.map((call, index) => ({
      name: call.name,
      arguments: call.arguments,
      raw: index === 0 ? raw : '',
    })),
  })
}

/**
 * Advances the detector over `pending + chunk`. With `final` the output has
 * ended: withheld text is released and an unterminated block is parsed as it
 * stands.
 */
const run = (state: DetectorState, chunk: string, final: boolean): Run => {
  const out: Array<Emission> = []
  let phase = state.phase
  let syntax = syntaxFor(state.block)
  let data = state.pending + chunk

  const suspended = (): Run => ({
    state: { phase, pending: data, block: syntax?.start },
    emissions: out,
  })
  const finished = (): Run => ({ state: emptyState, emissions: out })

  for (;;) {
    if (syntax !== undefined) {
      const scan = scanBlock(syntax, data)
      if (scan._tag === 'Incomplete') {
        if (!final) return suspended()
        emitCalls(out, data, parseBody(syntax, unfinishedBody(syntax, data)))
        return finished()
      }
      if (scan._tag === 'Invalid') {
        emitText(out, syntax.start)
        data = data.slice(syntax.start.length)
      } else {
        emitCalls(out, data.slice(0, scan.end), parseBody(syntax, scan.body))
        data = data.slice(scan.end)
      }
      syntax = undefined
      continue
    }

    if (phase === 'Start') {
      if (data.trim() === '') {
        if (!final) return suspended()
        emitText(out, data)
        return finished()
      }
      phase = /^\s*[{[]/.test(data) ? 'Json' : 'Free'
      continue
    }

    if (phase === 'Json') {
      const verdict = judgeWholeResponse(data)
      if (verdict._tag === 'Calls' && final) {
        emitCalls(out, data, verdict.calls)
        return finished()
      }
      if (verdict._tag !== 'Text' && !final) return suspended()
      phase = 'Free'
      continue
    }

    const found = firstMarker(data, starts)
    if (found !== undefined) {
      emitText(out, data.slice(0, found.index))
      data = data.slice(found.index)
      syntax = syntaxFor(found.marker)
      continue
    }
    if (final) {
      emitText(out, data)
      return finished()
    }
    const held = partialMarkerLength(data, starts)
    emitText(out, data.slice(0, data.length - held))
    data = data.slice(data.length - held)
    return suspended()
  }
}

const toParsed = (emissions: ReadonlyArray<Emission>): Parsed => ({
  text: emissions.map(e => (e._tag === 'Text' ? e.text : '')).join(''),
  toolCalls: emissions.flatMap(e => (e._tag === 'Calls' ? e.calls : [])),
})

/**
 * Feeds one chunk of streamed output. Returns the new state, the text that is
 * safe to emit now and the calls this chunk completed.
 *
 * Text that could still turn into a marker (`<tool_` at the end of a chunk)
 * is held back until later chunks settle it. From a marker on, everything is
 * buffered until its end, and the block is then parsed: it becomes calls, or,
 * when it does not parse, comes out verbatim as text. Output that starts with
 * `{` or `[` is withheld while it could still be a lone JSON call, and that
 * syntax is only recognised by `flush` (and `parse`), never mid-stream.
 *
 * The text is exact: across all `push` and `flush` results, the `text` plus the
 * `raw` of every call reproduce the input character for character.
 */
export const push = (
  state: DetectorState,
  chunk: string,
): readonly [DetectorState, Parsed] => {
  const result = run(state, chunk, false)
  return [result.state, toParsed(result.emissions)]
}

/**
 * Ends the stream. Returns what is still withheld: a partial marker becomes
 * text, a block that never closed is parsed as it stands (and is text when it
 * does not parse), and output that is a lone JSON call becomes the call.
 */
export const flush = (state: DetectorState): Parsed =>
  toParsed(run(state, '', true).emissions)

// ---------------------------------------------------------------------------
// Parsing a finished response
// ---------------------------------------------------------------------------

const leadingSpace = (text: string): string =>
  text.slice(0, text.length - text.trimStart().length)

const trailingSpace = (text: string): string =>
  text.slice(text.trimEnd().length)

const lineBreaks = (whitespace: string): number =>
  whitespace.split('\n').length - 1

/**
 * The separator left where a call was removed between `before` and `after`
 * whitespace. A call on a line of its own leaves that line break, blank
 * lines around it leave one blank line, and an inline call leaves a space.
 */
const gapAround = (before: string, after: string): string => {
  const breaks = Math.min(Math.max(lineBreaks(before), lineBreaks(after)), 2)
  if (breaks > 0) return '\n'.repeat(breaks)
  return before === '' && after === '' ? '' : ' '
}

/** Joins the text around removed calls so that no gaps are left where they were. */
const collapse = (emissions: ReadonlyArray<Emission>): string => {
  let result = ''
  let removed = false
  for (const emission of emissions) {
    if (emission._tag === 'Calls') {
      removed = true
    } else if (!removed) {
      result += emission.text
    } else if (emission.text.trim() !== '') {
      const head = result.trimEnd()
      const gap = gapAround(trailingSpace(result), leadingSpace(emission.text))
      result = head + (head === '' ? '' : gap) + emission.text.trimStart()
      removed = false
    }
  }
  return emissions.some(e => e._tag === 'Calls') ? result.trim() : result
}

/**
 * Parses a finished response in any recognised syntax. When calls are found,
 * `text` is the rest of the response with the blank lines around them
 * collapsed and the ends trimmed; a response without calls comes back
 * unchanged.
 */
export const parse = (text: string): Parsed => {
  const streamed = run(emptyState, text, false)
  const ended = run(streamed.state, '', true)
  const emissions = [...streamed.emissions, ...ended.emissions]
  return {
    text: collapse(emissions),
    toolCalls: toParsed(emissions).toolCalls,
  }
}

// ---------------------------------------------------------------------------
// Prompted tool calling
// ---------------------------------------------------------------------------

const catalogue = (tools: ReadonlyArray<ToolDefinition>): string =>
  [
    'You may call tools to answer. Each line below describes one tool as JSON, with a JSON Schema for its parameters:',
    '',
    '<tools>',
    ...tools.map(tool => JSON.stringify(tool)),
    '</tools>',
  ].join('\n')

const callFormat = [
  'To call a tool, reply with a JSON object holding the tool name and its arguments inside <tool_call></tool_call> tags, for example:',
  '',
  '<tool_call>',
  '{"name": "<tool name>", "arguments": {"<parameter>": "<value>"}}',
  '</tool_call>',
  '',
  'To call several tools, write several <tool_call> blocks. Wait for the results before you continue. When no tool is needed, answer normally without the tags.',
].join('\n')

const choiceRule = (
  toolChoice: LanguageModel.ToolChoice<string>,
): string | undefined => {
  if (toolChoice === 'required') {
    return 'You must call at least one of the available tools in your reply. Do not answer without calling a tool.'
  }
  if (typeof toolChoice === 'string') return undefined
  if ('tool' in toolChoice) {
    return `You must call the "${toolChoice.tool}" tool in your reply. Do not answer without calling it.`
  }
  const names = toolChoice.oneOf.map(name => `"${name}"`).join(', ')
  return toolChoice.mode === 'required'
    ? `Only these tools may be called: ${names}. You must call one of them in your reply.`
    : `Only these tools may be called: ${names}.`
}

/**
 * System-prompt text for models that need to be told how to call tools.
 *
 * Without native support (`nativeTools: false`, the chat template does not
 * render tools) it lists the tools and teaches the `<tool_call>{"name",
 * "arguments"}</tool_call>` convention that `parse` and `push` recognise. In
 * both cases it states the tool choice: `required` obliges the model to call
 * a tool, `{ tool }` names the one it must call, and `{ oneOf }` restricts it
 * to those tools (and obliges a call when its `mode` is `required`).
 *
 * Returns `undefined` when there is nothing to say: no tools, the `none`
 * choice (the caller omits the tools then), or `auto` with native support.
 */
export const instructions = (options: {
  readonly tools: ReadonlyArray<ToolDefinition>
  readonly toolChoice: LanguageModel.ToolChoice<string>
  readonly nativeTools: boolean
}): string | undefined => {
  const { tools, toolChoice, nativeTools } = options
  if (tools.length === 0 || toolChoice === 'none') return undefined
  const rule = choiceRule(toolChoice)
  const sections = [
    ...(nativeTools ? [] : [catalogue(tools), callFormat]),
    ...(rule === undefined ? [] : [rule]),
  ]
  return sections.length === 0 ? undefined : sections.join('\n\n')
}
