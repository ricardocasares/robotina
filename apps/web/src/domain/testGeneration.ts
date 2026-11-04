import { Array, Option, Record, Schema, String, pipe } from 'effect'
import { modifyFields } from 'foldkit/struct'

import { type Classifier, Kind } from './classifier'
import { Target } from './classifierFilter'
import { Expected } from './classifierTest'

/**
 * What the Run tests page asks a language model for, and what it does with the
 * reply: one brief per answer of the classifier, naming the business when
 * there is one, the question, every answer and the one these messages must
 * get; the object the model fills, which has exactly one key per message so
 * the grammar closes it; and the candidates the person reviews before any of
 * them becomes a test case. The answer is known rather than named by the
 * model, so a message can never come back under a wrong one.
 */

// THE OUTPUT

/** A generated example waiting for the person's verdict; `index` keys it in the review list. */
export const Candidate = Schema.Struct({
  index: Schema.Int,
  text: Schema.String,
  expected: Expected,
  isKept: Schema.Boolean,
})
export type Candidate = typeof Candidate.Type

// THE MODELS

/** The language models that write usable examples, best first; the first one downloaded is used. */
export const GENERATOR_PREFERENCE: ReadonlyArray<string> = [
  'onnx-community/gemma-4-E2B-it-ONNX',
  'onnx-community/Qwen3-0.6B-ONNX',
  'HuggingFaceTB/SmolLM2-360M-Instruct',
]

/** The model to write with: the one the person chose when it is downloaded, else the first of `GENERATOR_PREFERENCE` that is; `None` when no language model is downloaded. */
export const resolveGenerator = (
  maybeChosen: Option.Option<string>,
  downloaded: ReadonlyArray<string>,
): Option.Option<string> =>
  Option.match(
    Option.filter(maybeChosen, chosen => Array.contains(downloaded, chosen)),
    {
      onSome: Option.some,
      onNone: () =>
        Array.findFirst(GENERATOR_PREFERENCE, modelId =>
          Array.contains(downloaded, modelId),
        ),
    },
  )

// HOW LONG

/** How much each message says. */
export const Length = Schema.Literals(['Short', 'Medium', 'Long'])
export type Length = typeof Length.Type

export const LENGTHS: ReadonlyArray<Length> = ['Short', 'Medium', 'Long']

export const DEFAULT_LENGTH: Length = 'Medium'

const LENGTH_LABELS: Readonly<Record<Length, string>> = {
  Short: 'Short',
  Medium: 'A few sentences',
  Long: 'A paragraph',
}

/** The length as the Select offers it. */
export const lengthLabel = (length: Length): string => LENGTH_LABELS[length]

/** The Select's value as a length; `None` for anything else. */
export const parseLength: (value: string) => Option.Option<Length> =
  Schema.decodeUnknownOption(Length)

const LENGTH_INSTRUCTIONS: Readonly<Record<Length, string>> = {
  Short: 'Each message is short: under 15 words.',
  Medium: 'Each message is two or three sentences long.',
  Long: 'Each message is a paragraph of four to six sentences, with real detail: names, dates, amounts, what happened.',
}

/** Tokens a message of each length takes, with room to spare. */
const TOKENS_PER_MESSAGE: Readonly<Record<Length, number>> = {
  Short: 60,
  Medium: 160,
  Long: 360,
}

/** What the reply spends on the braces, the keys and the quotes. */
const OVERHEAD_TOKENS = 80

/** The most the model may write for `count` messages of `length`: generous, because this is the only cut-off left. */
export const maxTokensFor = (count: number, length: Length): number =>
  OVERHEAD_TOKENS + count * TOKENS_PER_MESSAGE[length]

// THE REPLY

const keyOf = (position: number): string => `message${position}`

/** The object the model fills for `count` messages: `message1` to `messageN`, all text, so it can neither run on nor stop short. */
export const outputOf = (count: number) =>
  Schema.Struct(
    Record.fromEntries(
      Array.makeBy(count, index => [keyOf(index + 1), Schema.String] as const),
    ),
  )

/** The messages of a decoded reply, in key order; a key it lacks is left out. */
export const messagesOf = (
  output: Readonly<Record<string, string>>,
  count: number,
): ReadonlyArray<string> =>
  Array.getSomes(
    Array.makeBy(count, index => Record.get(output, keyOf(index + 1))),
  )

// HOW MANY

export const DEFAULT_PER_ANSWER = 3

export const MIN_PER_ANSWER = 1

export const MAX_PER_ANSWER = 10

/** The number field's value as a count within the bounds; `None` for anything else. */
export const parsePerAnswer = (value: string): Option.Option<number> => {
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) {
    return Option.none()
  }
  const count = Number(trimmed)

  return count >= MIN_PER_ANSWER && count <= MAX_PER_ANSWER
    ? Option.some(count)
    : Option.none()
}

// THE ANSWERS

/** One answer the classifier can give, as the brief lists it. */
export type Answer = Readonly<{
  label: string
  maybeDescription: Option.Option<string>
}>

/** The options, the levels lowest first, or yes and no with what each looks like. */
export const answersOf = (classifier: Classifier): ReadonlyArray<Answer> =>
  Kind.match<ReadonlyArray<Answer>>(classifier.kind, {
    Choice: ({ options }) => options,
    Score: ({ levels }) => levels,
    YesNo: ({ maybeYes, maybeNo }) => [
      { label: 'yes', maybeDescription: maybeYes },
      { label: 'no', maybeDescription: maybeNo },
    ],
  })

// THE BRIEF

const kindLine = (classifier: Classifier): string =>
  Kind.match(classifier.kind, {
    Choice: () => 'The answer is one of these, with no order between them:',
    Score: () => 'The answer is a level on this scale, lowest first:',
    YesNo: () => 'The answer is yes or no:',
  })

const answerLine = ({ label, maybeDescription }: Answer): string =>
  Option.match(maybeDescription, {
    onNone: () => `- ${label}`,
    onSome: description => `- ${label}: ${description}`,
  })

const businessLine = (business: string): ReadonlyArray<string> =>
  String.isEmpty(business.trim()) ? [] : [`The business: ${business.trim()}.`]

const languageLine = (business: string): string =>
  String.isEmpty(business.trim())
    ? 'Write the messages in the language of the question above.'
    : 'Write the messages in the language of the question above, unless the business description says customers write in another one.'

type PromptArgs = Readonly<{
  classifier: Classifier
  answer: Answer
  business: string
  count: number
  length: Length
}>

/** What the model is told to write `count` messages that get `answer`: the business when there is one, the question, every answer so the messages tell them apart, and how long each message is. */
export const prompt = ({
  classifier,
  answer,
  business,
  count,
  length,
}: PromptArgs): string =>
  [
    'You write realistic WhatsApp messages that customers send to a business, to test a message classifier.',
    ...businessLine(business),
    `The classifier asks of each message: ${classifier.question}`,
    kindLine(classifier),
    ...Array.map(answersOf(classifier), answerLine),
    `Write ${count} different messages that should get the answer "${answer.label}". Each one must clearly get that answer and not any of the others.`,
    'Each message is one WhatsApp message as a real person would type it: informal, sometimes with typos or no punctuation, no greeting required, no two alike.',
    LENGTH_INSTRUCTIONS[length],
    languageLine(business),
  ].join('\n')

// THE CANDIDATES

/** The messages written for one answer as candidates, kept until the person unticks them: trimmed, with no empty text, none already in `seen` and none twice; `startIndex` numbers the first. */
export const candidatesOf = ({
  answer,
  messages,
  startIndex,
  seen,
}: Readonly<{
  answer: string
  messages: ReadonlyArray<string>
  startIndex: number
  seen: ReadonlyArray<string>
}>): ReadonlyArray<Candidate> =>
  pipe(
    messages,
    Array.map(message => message.trim()),
    Array.filter(text => !String.isEmpty(text) && !Array.contains(seen, text)),
    Array.dedupe,
    Array.map((text, position): Candidate => ({
      index: startIndex + position,
      text,
      expected: Target.Label({ label: answer }),
      isKept: true,
    })),
  )

export const keptOf = (
  candidates: ReadonlyArray<Candidate>,
): ReadonlyArray<Candidate> =>
  Array.filter(candidates, candidate => candidate.isKept)

export const toggle = (
  candidates: ReadonlyArray<Candidate>,
  index: number,
  isKept: boolean,
): ReadonlyArray<Candidate> =>
  Array.map(candidates, candidate =>
    candidate.index === index ? { ...candidate, isKept } : candidate,
  )

/** Every candidate kept, or every one dropped. */
export const setAllKept = (
  candidates: ReadonlyArray<Candidate>,
  isKept: boolean,
): ReadonlyArray<Candidate> =>
  Array.map(candidates, candidate =>
    modifyFields(candidate, { isKept: () => isKept }),
  )
