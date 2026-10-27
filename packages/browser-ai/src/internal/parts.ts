import { Result } from 'effect'
import type { Response } from 'effect/ai'

import type { FinishReason, GenerateEvent } from '../Protocol'
import * as Reasoning from '../Reasoning'
import * as ToolCalls from '../ToolCalls'

/**
 * Turns the text a model generated into `effect/ai` response parts. The model
 * writes reasoning, tool calls and answers into one string; the text layer
 * (`Reasoning`, `ToolCalls`) recognises each, and this module orders what it
 * finds into the parts the framework expects.
 *
 * - `interpret` handles a finished response (the non-streaming path).
 * - The assembler (`initial`, `step`, `pushDelta`, `finish`) is a pure
 *   state machine for a streamed response: feed it the engine's events and it
 *   returns the stream parts to emit. Part ids are placeholders (`"0"`, `"1"`,
 *   … in the order parts open); the caller swaps them for generated ones.
 *
 * Nothing here performs effects, so both paths are tested without a model.
 *
 * @module
 */

type Part = Response.StreamPartEncoded

/**
 * How generated text is read. `Text` splits reasoning from the answer.
 * `ToolCalls` also recovers tool calls from the answer. `Json` reads the
 * answer as one JSON value, so no tool-call syntax is looked for (a lone JSON
 * object would otherwise be mistaken for a call).
 */
export type Mode = 'Text' | 'ToolCalls' | 'Json'

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

/** The label Gemma writes first inside its reasoning channel. */
const THOUGHT_LABEL = 'thought\n'

/** Drops the `thought\n` label Gemma puts at the start of its reasoning. */
export const stripThoughtLabel = (text: string): string =>
  text.startsWith(THOUGHT_LABEL) ? text.slice(THOUGHT_LABEL.length) : text

const isJson = (text: string): boolean =>
  Result.isSuccess(
    Result.try({ try: (): unknown => JSON.parse(text), catch: () => text }),
  )

/** End (exclusive) of the bracket pair opening at `start`, ignoring brackets in strings. */
const balancedEnd = (text: string, start: number): number | undefined => {
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < text.length; index++) {
    const char = text.charAt(index)
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
    } else if (char === '"') {
      inString = true
    } else if (char === '{' || char === '[') {
      depth++
    } else if (char === '}' || char === ']') {
      depth--
      if (depth === 0) return index + 1
    }
  }
  return undefined
}

/**
 * Cuts the first JSON object or array out of a model's answer, so a reply
 * wrapped in a ` ```json ` fence or surrounded by prose still decodes. Spans
 * that balance but do not parse (`{like this}` in a sentence) are skipped.
 * When no JSON is found the trimmed text comes back, so the caller's decoder
 * reports what the model actually said.
 */
export const extractJson = (text: string): string => {
  let start = 0
  while (start < text.length) {
    const char = text.charAt(start)
    const end =
      char === '{' || char === '[' ? balancedEnd(text, start) : undefined
    if (end === undefined) {
      start++
    } else if (isJson(text.slice(start, end))) {
      return text.slice(start, end)
    } else {
      start = end
    }
  }
  return text.trim()
}

/**
 * The `finish` reason: any parsed call makes it `tool-calls`, otherwise the
 * engine's `length` carries over, `unknown` stands for an engine that never
 * said, and everything else is `stop`.
 */
export const finishReason = (
  engine: FinishReason | undefined,
  toolCalls: number,
): Response.FinishReason => {
  if (toolCalls > 0) return 'tool-calls'
  if (engine === undefined) return 'unknown'
  return engine === 'length' ? 'length' : 'stop'
}

/** Token counts in the encoded `Usage` shape; an unknown count is left out. */
export const usage = (
  inputTokens: number | undefined,
  outputTokens: number | undefined,
) => ({
  inputTokens: inputTokens === undefined ? {} : { total: inputTokens },
  outputTokens: outputTokens === undefined ? {} : { total: outputTokens },
})

// ---------------------------------------------------------------------------
// A finished response
// ---------------------------------------------------------------------------

/** What a finished response holds, in the order it becomes parts. */
export interface Interpreted {
  /** One entry per block of reasoning, without Gemma's `thought\n` label. */
  readonly reasoning: ReadonlyArray<string>
  /** The answer without reasoning or tool calls; the JSON value in `Json` mode. */
  readonly text: string
  readonly toolCalls: ReadonlyArray<ToolCalls.ParsedToolCall>
}

/** Settings shared by `interpret` and the assembler. */
export interface InterpretOptions {
  readonly mode: Mode
  /** Reasoning delimiters; `Reasoning.defaultDelimiters` when omitted. */
  readonly delimiters?: ReadonlyArray<Reasoning.Delimiters> | undefined
}

/**
 * Reads a finished response: splits the reasoning from the answer, then, by
 * `mode`, recovers the tool calls from the answer or cuts the JSON value out
 * of it. An answer that is only whitespace counts as empty.
 */
export const interpret = (
  output: string,
  options: InterpretOptions,
): Interpreted => {
  const segments = Reasoning.split(output, options.delimiters)
  const reasoning = segments
    .filter(segment => segment._tag === 'Reasoning')
    .map(segment => stripThoughtLabel(segment.text))
    .filter(text => text !== '')
  const answer = segments
    .filter(segment => segment._tag === 'Text')
    .map(segment => segment.text)
    .join('')
  switch (options.mode) {
    case 'Json':
      return { reasoning, text: extractJson(answer), toolCalls: [] }
    case 'ToolCalls': {
      const parsed = ToolCalls.parse(answer)
      return { reasoning, ...parsed, text: visible(parsed.text) }
    }
    case 'Text':
      return { reasoning, text: visible(answer), toolCalls: [] }
  }
}

const visible = (text: string): string => (text.trim() === '' ? '' : text)

// ---------------------------------------------------------------------------
// A streamed response
// ---------------------------------------------------------------------------

type Kind = 'text' | 'reasoning'

/** The text or reasoning part currently open, by its placeholder id. */
interface Open {
  readonly kind: Kind
  readonly slot: string
}

/**
 * Whether the start of a reasoning part is still being checked for Gemma's
 * `thought\n` label. Text that could become the label is held back until it
 * is settled, so the label never reaches a delta.
 */
type Label =
  | { readonly _tag: 'Checking'; readonly held: string }
  | { readonly _tag: 'Checked' }

const checking: Label = { _tag: 'Checking', held: '' }
const checked: Label = { _tag: 'Checked' }

/**
 * The assembler's state. It is plain data: keep it between events and hand it
 * back to `step`; never read its fields.
 */
export interface AssemblerState {
  readonly mode: Mode
  readonly interruptAfterToolCalls: boolean
  readonly reasoning: Reasoning.State
  readonly detector: ToolCalls.DetectorState
  readonly label: Label
  readonly open: Open | undefined
  /** Placeholder ids handed out so far. */
  readonly slots: number
  /** Tool calls emitted so far. */
  readonly toolCalls: number
  readonly inputTokens: number | undefined
  /** Set once the `finish` part is out; later events produce nothing. */
  readonly done: boolean
}

/** Settings of the assembler. */
export interface AssemblerOptions extends InterpretOptions {
  /**
   * End the response at the delta that completes the first tool call: the
   * parts for every call that delta completed are emitted, then `finish`, and
   * later deltas are ignored.
   */
  readonly interruptAfterToolCalls: boolean
}

/** The state before any event. */
export const initial = (options: AssemblerOptions): AssemblerState => ({
  mode: options.mode,
  interruptAfterToolCalls: options.interruptAfterToolCalls,
  reasoning: Reasoning.emptyState(options.delimiters),
  detector: ToolCalls.emptyState,
  label: checking,
  open: undefined,
  slots: 0,
  toolCalls: 0,
  inputTokens: undefined,
  done: false,
})

type Step = readonly [AssemblerState, ReadonlyArray<Part>]

/** Runs `next` on the state a step ended in, appending the parts it produces. */
const chain = (step: Step, next: (state: AssemblerState) => Step): Step => {
  const [state, parts] = step
  const [following, more] = next(state)
  return [following, more.length === 0 ? parts : [...parts, ...more]]
}

/** Folds `f` over `items`, threading the state and collecting the parts. */
const chainEach = <A>(
  step: Step,
  items: ReadonlyArray<A>,
  f: (state: AssemblerState, item: A) => Step,
): Step =>
  items.reduce((acc, item) => chain(acc, state => f(state, item)), step)

const startPart = ({ kind, slot }: Open): Part =>
  kind === 'text'
    ? { type: 'text-start', id: slot }
    : { type: 'reasoning-start', id: slot }

const deltaPart = ({ kind, slot }: Open, delta: string): Part =>
  kind === 'text'
    ? { type: 'text-delta', id: slot, delta }
    : { type: 'reasoning-delta', id: slot, delta }

const endPart = ({ kind, slot }: Open): Part =>
  kind === 'text'
    ? { type: 'text-end', id: slot }
    : { type: 'reasoning-end', id: slot }

/** Ends the open part, if any. */
const closePart = (state: AssemblerState): Step =>
  state.open === undefined
    ? [state, []]
    : [{ ...state, open: undefined }, [endPart(state.open)]]

/**
 * Appends text to the open part of `kind`; a part of the other kind is closed
 * and a new one opened first. Parts open on their first character, so a block
 * that turns out empty leaves nothing behind.
 */
const emit = (state: AssemblerState, kind: Kind, text: string): Step => {
  if (text === '') return [state, []]
  const { open } = state
  if (open?.kind === kind) return [state, [deltaPart(open, text)]]
  const [closed, ending] = closePart(state)
  const next: Open = { kind, slot: String(closed.slots) }
  return [
    { ...closed, open: next, slots: closed.slots + 1 },
    [...ending, startPart(next), deltaPart(next, text)],
  ]
}

const emitCall = (
  state: AssemblerState,
  call: ToolCalls.ParsedToolCall,
): Step => {
  const id = String(state.slots)
  return [
    { ...state, slots: state.slots + 1, toolCalls: state.toolCalls + 1 },
    [
      {
        type: 'tool-params-start',
        id,
        name: call.name,
        providerExecuted: false,
      },
      { type: 'tool-params-delta', id, delta: JSON.stringify(call.arguments) },
      { type: 'tool-params-end', id },
      {
        type: 'tool-call',
        id,
        name: call.name,
        params: call.arguments,
        providerExecuted: false,
      },
    ],
  ]
}

/** Emits the calls, closing the open part first so they never sit inside text. */
const emitCalls = (
  state: AssemblerState,
  calls: ReadonlyArray<ToolCalls.ParsedToolCall>,
): Step =>
  calls.length === 0
    ? [state, []]
    : chainEach(closePart(state), calls, emitCall)

/** Emits what the detector released: its text, then its calls. */
const emitParsed = (state: AssemblerState, parsed: ToolCalls.Parsed): Step =>
  chain(emit(state, 'text', parsed.text), next =>
    emitCalls(next, parsed.toolCalls),
  )

/**
 * Splits Gemma's label off the start of a reasoning part: returns the label
 * state and the text that may be shown.
 */
const readLabel = (label: Label, text: string): readonly [Label, string] => {
  if (label._tag === 'Checked') return [label, text]
  const seen = label.held + text
  if (seen.startsWith(THOUGHT_LABEL)) {
    return [checked, seen.slice(THOUGHT_LABEL.length)]
  }
  return THOUGHT_LABEL.startsWith(seen)
    ? [{ _tag: 'Checking', held: seen }, '']
    : [checked, seen]
}

const applyReasoning = (state: AssemblerState, text: string): Step => {
  const [label, shown] = readLabel(state.label, text)
  return emit({ ...state, label }, 'reasoning', shown)
}

/** Ends a reasoning part: releases text held for the label check, and re-arms the check. */
const endReasoning = (state: AssemblerState): Step => {
  const held = state.label._tag === 'Checking' ? state.label.held : ''
  return emit({ ...state, label: checking }, 'reasoning', held)
}

const applyText = (state: AssemblerState, text: string): Step =>
  chain(endReasoning(state), next => {
    if (next.mode !== 'ToolCalls') return emit(next, 'text', text)
    const [detector, parsed] = ToolCalls.push(next.detector, text)
    return emitParsed({ ...next, detector }, parsed)
  })

const applySegment = (
  state: AssemblerState,
  segment: Reasoning.Segment,
): Step =>
  segment._tag === 'Reasoning'
    ? applyReasoning(state, segment.text)
    : applyText(state, segment.text)

/** Releases everything the three state machines still hold and closes the open part. */
const flush = (state: AssemblerState): Step => {
  const drained = chainEach(
    [state, []],
    Reasoning.flush(state.reasoning),
    applySegment,
  )
  const released = chain(drained, endReasoning)
  const detected = chain(released, next =>
    next.mode === 'ToolCalls'
      ? emitParsed(
          { ...next, detector: ToolCalls.emptyState },
          ToolCalls.flush(next.detector),
        )
      : [next, []],
  )
  return chain(detected, closePart)
}

/** The engine's closing numbers, when it gave them. */
export interface FinishInfo {
  readonly reason: FinishReason
  readonly inputTokens: number
  readonly outputTokens: number
}

const settle = (state: AssemblerState, info: FinishInfo | undefined): Step =>
  chain(flush(state), next => [
    { ...next, done: true },
    [
      {
        type: 'finish',
        reason: finishReason(info?.reason, next.toolCalls),
        usage: usage(info?.inputTokens ?? next.inputTokens, info?.outputTokens),
      },
    ],
  ])

/** Records the prompt's token count, which `finish` reports if the engine never does. */
export const start = (
  state: AssemblerState,
  inputTokens: number,
): AssemblerState => ({ ...state, inputTokens })

/**
 * Feeds one streamed delta. Returns the new state and the parts it completes:
 * reasoning and text deltas (opening and closing parts as the kind changes)
 * and, for each tool call the delta finished, the `tool-params-*` parts and
 * the `tool-call`. With `interruptAfterToolCalls`, the delta that produced
 * the first call also ends the response with a `finish` part.
 */
export const pushDelta = (state: AssemblerState, text: string): Step => {
  if (state.done) return [state, []]
  const [reasoning, segments] = Reasoning.push(state.reasoning, text)
  const pushed = chainEach(
    [{ ...state, reasoning }, []],
    segments,
    applySegment,
  )
  const [after] = pushed
  return after.interruptAfterToolCalls && after.toolCalls > 0
    ? chain(pushed, next => settle(next, undefined))
    : pushed
}

/**
 * Ends the response: flushes the reasoning and tool-call machines, closes the
 * open part and emits `finish` with the engine's reason and token counts (the
 * reason is `tool-calls` whenever a call was emitted). Does nothing after an
 * interruption already finished the response.
 */
export const finish = (
  state: AssemblerState,
  info: FinishInfo | undefined,
): Step => (state.done ? [state, []] : settle(state, info))

/** One engine event through the assembler. */
export const step = (
  state: AssemblerState,
  event: GenerateEvent,
): readonly [AssemblerState, ReadonlyArray<Part>] => {
  switch (event._tag) {
    case 'Start':
      return [start(state, event.inputTokens), []]
    case 'TextDelta':
      return pushDelta(state, event.text)
    case 'Finish':
      return finish(state, event)
  }
}
