import { Result } from 'effect'

import type { Layout } from './decisionSequence'
import { isRecord, toRecord } from './guards'

/**
 * What a decision model's `config.json` says about it. Each family keeps a
 * section of its own: `open_jev` (DeBERTa-v3 with `[STATE]`, `[Q]` and `[OPT]`
 * marker tokens) and `kev` (Qwen3 with five delimiter tokens, their ids under
 * `delimiter_ids`). The section names the family and holds its limits and
 * calibrated temperature; marker ids the configuration lacks come from the
 * tokenizer.
 *
 * @module
 */

export type FamilyName = 'kev' | 'open-jev'

/** A decision model's family and the defaults a request falls back to. */
export interface Family {
  readonly name: FamilyName
  readonly layout: Layout
  readonly temperature: number
  readonly maxStateTokens: number
  /** The whole sequence for open-jev, the state plus one question for kev. */
  readonly maxLength: number
  /** Options one question may have. */
  readonly maxOptions: number
}

/** The single token id a marker text encodes to, if it encodes to one. */
export type TokenId = (marker: string) => number | undefined

/** Which family the configuration describes, if any. */
export const familyName = (
  config: Record<string, unknown>,
): FamilyName | undefined => {
  if (isRecord(config['kev'])) return 'kev'
  if (isRecord(config['open_jev'])) return 'open-jev'
  return undefined
}

const numberAt = (
  section: Record<string, unknown>,
  key: string,
  fallback: number,
): number => {
  const value = section[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

const markerId = (
  tokenId: TokenId,
  marker: string,
): Result.Result<number, string> => {
  const id = tokenId(marker)
  return id === undefined
    ? Result.fail(
        `the tokenizer does not encode the marker ${marker} as one token`,
      )
    : Result.succeed(id)
}

/** kev delimiters: their key in `delimiters`/`delimiter_ids` and the default token. */
const kevDelimiters = {
  state: ['state', '<|fim_prefix|>'],
  question: ['question', '<|fim_middle|>'],
  optionStart: ['option_start', '<|box_start|>'],
  optionEnd: ['option_end', '<|box_end|>'],
  decide: ['decide', '<|fim_suffix|>'],
} as const

/**
 * kev: each delimiter id from `delimiter_ids`, else its name in `delimiters`
 * (or the default token) through the tokenizer. Temperature 1, 8192 state
 * tokens, 8192 tokens per branch, 255 options unless the section says
 * otherwise.
 */
const kev = (
  section: Record<string, unknown>,
  tokenId: TokenId,
): Result.Result<Family, string> => {
  const ids = toRecord(section['delimiter_ids'])
  const names = toRecord(section['delimiters'])
  const delimiter = (
    key: keyof typeof kevDelimiters,
  ): Result.Result<number, string> => {
    const [configKey, fallback] = kevDelimiters[key]
    const id = ids[configKey]
    if (typeof id === 'number' && Number.isInteger(id)) {
      return Result.succeed(id)
    }
    const name = names[configKey]
    return markerId(tokenId, typeof name === 'string' ? name : fallback)
  }
  return Result.all({
    state: delimiter('state'),
    question: delimiter('question'),
    optionStart: delimiter('optionStart'),
    optionEnd: delimiter('optionEnd'),
    decide: delimiter('decide'),
  }).pipe(
    Result.map((delimiters): Family => ({
      name: 'kev',
      layout: { _tag: 'Kev', delimiters },
      temperature: numberAt(section, 'temperature', 1),
      maxStateTokens: numberAt(section, 'max_state_tokens', 8192),
      maxLength: numberAt(section, 'max_branch_tokens', 8192),
      maxOptions: numberAt(section, 'max_options', 255),
    })),
  )
}

/**
 * open-jev: the `[CLS]`, `[SEP]`, `[STATE]`, `[Q]` and `[OPT]` ids through
 * the tokenizer. Temperature 1.05, 256 state tokens and 512 in all unless
 * the section says otherwise; 255 options.
 */
const openJev = (
  section: Record<string, unknown>,
  tokenId: TokenId,
): Result.Result<Family, string> =>
  Result.all({
    cls: markerId(tokenId, '[CLS]'),
    sep: markerId(tokenId, '[SEP]'),
    state: markerId(tokenId, '[STATE]'),
    question: markerId(tokenId, '[Q]'),
    option: markerId(tokenId, '[OPT]'),
  }).pipe(
    Result.map((markers): Family => ({
      name: 'open-jev',
      layout: { _tag: 'OpenJev', markers },
      temperature: numberAt(section, 'temperature', 1.05),
      maxStateTokens: numberAt(section, 'max_state_tokens', 256),
      maxLength: numberAt(section, 'max_len', 512),
      maxOptions: 255,
    })),
  )

/** The family settings of a configuration `familyName` recognised. */
export const family = (
  name: FamilyName,
  config: Record<string, unknown>,
  tokenId: TokenId,
): Result.Result<Family, string> =>
  name === 'kev'
    ? kev(toRecord(config['kev']), tokenId)
    : openJev(toRecord(config['open_jev']), tokenId)

/**
 * Caller text with every `<|name|>` turned into `<¦name¦>`, for kev, whose
 * graph finds its structure by delimiter id: text can then never produce a
 * delimiter token. open-jev reads its structure from the `seg` input and
 * takes text unchanged.
 */
export const escape = (name: FamilyName, text: string): string =>
  name === 'kev' ? text.replace(/<\|([A-Za-z0-9_]+)\|>/g, '<¦$1¦>') : text
