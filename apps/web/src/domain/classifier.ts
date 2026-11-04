import { Array, Match, Option, Order, Record, Schema, pipe } from 'effect'
import { Decision } from 'effect/ai'
import { defineTaggedUnion } from 'foldkit/schema'

/**
 * A question the person asks of every incoming message, in one of the three
 * shapes a decision model answers: one option out of a list, a level on a
 * scale, or yes or no. A classifier is an `effect/ai` `Decision` with a
 * name and a version: `toDecision` builds the decision the model scores,
 * and a change to the question or its options bumps the version, so a
 * verdict remembers which wording it answered.
 */

export const ClassifierId = Schema.String
export type ClassifierId = typeof ClassifierId.Type

/** One option of a choice or one level of a scale: a short label and, for the model, what belongs under it. */
export const ChoiceOption = Schema.Struct({
  label: Schema.String,
  maybeDescription: Schema.Option(Schema.String),
})
export type ChoiceOption = typeof ChoiceOption.Type

export const Kind = defineTaggedUnion({
  /** At least two options, with no order between them and no catch-all (the model picks it). */
  Choice: { options: Schema.Array(ChoiceOption) },
  /** Two to five levels, lowest first. */
  Score: { levels: Schema.Array(ChoiceOption) },
  /** A clean question; what a yes and a no look like, when either is described, helps the model a lot. */
  YesNo: {
    maybeYes: Schema.Option(Schema.String),
    maybeNo: Schema.Option(Schema.String),
  },
})
export type Kind = typeof Kind.Type

export const Classifier = Schema.Struct({
  id: ClassifierId,
  /** Short; the chip and the filter use it: 'Área', 'Urgente'. */
  name: Schema.String,
  /** The instructions, phrased as a question about `message`. */
  question: Schema.String,
  kind: Kind,
  isEnabled: Schema.Boolean,
  /** Chips under the message and on the chat row. */
  showsInChat: Schema.Boolean,
  /** Its colour on the OKLCH wheel, picked once by `ClassifierColor.pick`. */
  hue: Schema.Int,
  /** Bumped by every change to the question or the kind. */
  version: Schema.Int,
  /** Seconds. */
  updatedAt: Schema.Int,
})
export type Classifier = typeof Classifier.Type

/** The three shapes by name, for a picker: the `_tag` of a `Kind`. */
export const KindTag = Schema.Literals(['Choice', 'Score', 'YesNo'])
export type KindTag = typeof KindTag.Type

export const KIND_TAGS: ReadonlyArray<KindTag> = KindTag.literals

export const tagOf = (kind: Kind): KindTag => kind._tag

export const tagLabel = (tag: KindTag): string =>
  Match.value(tag).pipe(
    Match.when('Choice', () => 'One of a list'),
    Match.when('Score', () => 'A level on a scale'),
    Match.when('YesNo', () => 'Yes or no'),
    Match.exhaustive,
  )

/** One sentence on when the shape fits, for the editor's cards. */
export const tagDescription = (tag: KindTag): string =>
  Match.value(tag).pipe(
    Match.when(
      'Choice',
      () =>
        'The answer is one of the options you name, like which department a message is for.',
    ),
    Match.when(
      'Score',
      () =>
        'The answer is a level from low to high, like how urgent a message is.',
    ),
    Match.when(
      'YesNo',
      () =>
        'The answer is simply yes or no, like whether a message needs a reply today.',
    ),
    Match.exhaustive,
  )

export const kindLabel = (kind: Kind): string =>
  Kind.match(kind, {
    Choice: () => 'One of a list',
    Score: () => 'A scale',
    YesNo: () => 'Yes or no',
  })

/** A choice needs this many options; a scale this many levels. */
export const MIN_OPTIONS = 2

/** A scale with more levels than this scores worse than a shorter one. */
export const MAX_LEVELS = 5

const CATCH_ALL_LABELS: ReadonlyArray<string> = [
  'other',
  'others',
  'otro',
  'otra',
  'otros',
  'otras',
  'none',
  'ninguno',
  'ninguna',
  'nothing',
  'nada',
  'n/a',
  'misc',
  'miscellaneous',
  'unknown',
  'desconocido',
]

/** Whether a label reads as a catch-all (`other`, `otro`, `none`), which the decision model over-picks. */
export const isCatchAllLabel = (label: string): boolean =>
  Array.contains(CATCH_ALL_LABELS, label.trim().toLowerCase())

const isSameKind = Schema.toEquivalence(Kind)

/** Whether two classifiers ask the same thing: the question and the kind; a verdict of one is valid for the other. */
export const isSameDefinition = (a: Classifier, b: Classifier): boolean =>
  a.question === b.question && isSameKind(a.kind, b.kind)

/** Names compared the way a person reads them: accents and case set aside (`Área` sits with `area`), then by id. */
const byLocaleName: Order.Order<string> = Order.make((self, that) =>
  self.localeCompare(that, undefined, { sensitivity: 'base' }) < 0
    ? -1
    : self.localeCompare(that, undefined, { sensitivity: 'base' }) > 0
      ? 1
      : 0,
)

/** By name, case and accents set aside, then by id. */
export const byName: Order.Order<Classifier> = Order.combine(
  Order.mapInput(byLocaleName, (classifier: Classifier) => classifier.name),
  Order.mapInput(Order.String, (classifier: Classifier) => classifier.id),
)

export const enabledOf = (
  classifiers: ReadonlyArray<Classifier>,
): ReadonlyArray<Classifier> =>
  Array.filter(classifiers, classifier => classifier.isEnabled)

export const findById = (
  classifiers: ReadonlyArray<Classifier>,
  id: ClassifierId,
): Option.Option<Classifier> =>
  Array.findFirst(classifiers, classifier => classifier.id === id)

const describe = (option: ChoiceOption): string =>
  Option.getOrElse(option.maybeDescription, () => option.label)

/** The decision kinds a classifier maps onto: everything a text model scores. */
export type ScoredDecision = Exclude<Decision.Any, Decision.Locate>

/** The `effect/ai` decision the model scores for a classifier. */
export const toDecision = (classifier: Classifier): ScoredDecision =>
  Kind.match<ScoredDecision>(classifier.kind, {
    Choice: ({ options }) =>
      Decision.classify({
        instructions: classifier.question,
        criteria: Record.fromEntries(
          Array.map(options, option => [
            option.label,
            Option.getOrNull(option.maybeDescription),
          ]),
        ),
      }),
    Score: ({ levels }) =>
      Decision.rate({
        instructions: classifier.question,
        criteria: Array.map(levels, level => ({
          label: level.label,
          description: describe(level),
        })),
      }),
    YesNo: ({ maybeYes, maybeNo }) =>
      Decision.probability({
        instructions: classifier.question,
        ...(Option.isSome(maybeYes) || Option.isSome(maybeNo)
          ? {
              criteria: {
                true: Option.getOrElse(maybeYes, () => 'yes'),
                false: Option.getOrElse(maybeNo, () => 'no'),
              },
            }
          : {}),
      }),
  })

/** The classifiers given, enabled or not, as the decisions of one `Decision.make`, keyed by id. */
export const toDecisions = (
  classifiers: ReadonlyArray<Classifier>,
): Record<string, ScoredDecision> =>
  pipe(
    classifiers,
    Array.map(classifier => [classifier.id, toDecision(classifier)] as const),
    Record.fromEntries,
  )

/** Names the set of enabled classifiers and their versions: a job scored under one set is not the same job under another. */
export const setKeyOf = (classifiers: ReadonlyArray<Classifier>): string =>
  pipe(
    enabledOf(classifiers),
    Array.map(classifier => `${classifier.id}@${classifier.version}`),
    Array.sort(Order.String),
    Array.join(','),
  )
