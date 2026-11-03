import { Array, Option, Schema, String, pipe } from 'effect'

import { type Classifier, Kind } from './classifier'
import { Target } from './classifierFilter'
import { Expected } from './classifierTest'

/**
 * What the Tests tab asks a language model for, and what it does with the
 * reply: a brief with the business, the question and every answer, the
 * object the model fills, and the candidates the person reviews before any
 * of them becomes a test case. The model names an answer by its label; a
 * reply that names none of them, or has no text, is dropped before the
 * person sees it.
 */

// THE OUTPUT

export const Example = Schema.Struct({
  /** One WhatsApp message, as a customer would send it. */
  text: Schema.String,
  /** The label of the answer the message should get. */
  expected: Schema.String,
})
export type Example = typeof Example.Type

/** The object `generateObject` decodes: an object root keeps a small model to the schema better than a bare array. */
export const Output = Schema.Struct({ examples: Schema.Array(Example) })
export type Output = typeof Output.Type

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

const DEFAULT_BUSINESS = 'a small business'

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

/** What the model is told: the business, the question, the answers, how many to write and how a WhatsApp message reads. */
export const prompt = (
  classifier: Classifier,
  businessDescription: string,
  perAnswer: number,
): string => {
  const business = String.isEmpty(businessDescription.trim())
    ? DEFAULT_BUSINESS
    : businessDescription.trim()
  const answers = Array.map(answersOf(classifier), answerLine)

  return [
    'You write realistic WhatsApp messages that customers send to a business, to test a message classifier.',
    `The business: ${business}.`,
    `The classifier asks of each message: ${classifier.question}`,
    kindLine(classifier),
    ...answers,
    `Write ${perAnswer} messages for each answer, in the language the customers of this business write in. Each message is one short WhatsApp message as a real person would type it: informal, sometimes with typos or no punctuation, no greeting required, no two alike. Set expected to the label of the answer the message should get, exactly as listed.`,
  ].join('\n')
}

// THE CANDIDATES

const normalise = (label: string): string => label.trim().toLowerCase()

const findLabel = (
  classifier: Classifier,
  expected: string,
): Option.Option<string> =>
  pipe(
    answersOf(classifier),
    Array.findFirst(answer => normalise(answer.label) === normalise(expected)),
    Option.map(answer => answer.label),
  )

/** The examples that name one of the answers and carry text, as unchecked candidates; a text written twice is kept once. */
export const toCandidates = (
  classifier: Classifier,
  examples: ReadonlyArray<Example>,
): ReadonlyArray<Candidate> =>
  pipe(
    examples,
    Array.map(example =>
      String.isEmpty(example.text.trim())
        ? Option.none()
        : Option.map(findLabel(classifier, example.expected), label => ({
            text: example.text.trim(),
            expected: Target.Label({ label }),
          })),
    ),
    Array.getSomes,
    Array.dedupeWith((a, b) => a.text === b.text),
    Array.map(({ text, expected }, index): Candidate => ({
      index,
      text,
      expected,
      isKept: false,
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
