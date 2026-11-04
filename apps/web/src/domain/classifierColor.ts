import { Array, Option, Order, Record, pipe } from 'effect'

import { type Classifier, Kind, type KindTag } from './classifier'

/**
 * A classifier's colour, kept as one hue on the OKLCH wheel: the design
 * system's `Tint` turns it into a dot, a chip and a bar with lightness and
 * chroma fixed per theme, so every hue reads as well in light as in dark.
 *
 * The hue is picked once, when the classifier is created, as far as it can
 * be from the hues already taken, and stored with the classifier: it never
 * changes after that, whatever happens to the others. The wheel leaves out
 * the reds around the destructive token, so a classifier never reads as an
 * error.
 *
 * An answer has a colour too, worked out from the classifier's hue and where
 * the answer sits in its list, so nothing more is stored: the first answer
 * takes the classifier's colour and adding an answer leaves the others as they
 * are. A scale runs as a ramp from its lowest level to its highest; any other
 * list steps around the arc by the golden ratio, which keeps neighbours apart
 * however many there are. Reordering a list reorders its colours, and answers
 * of different classifiers can come out alike.
 */

const WHEEL = 360

/** Where the usable arc starts, past the destructive reds. */
const ARC_START = 45

/** How much of the wheel a hue may come from. */
const ARC_LENGTH = 320

const HASH_OFFSET = 2_166_136_261

const HASH_PRIME = 16_777_619

/** FNV-1a: the same id always lands on the same number. */
const hashOf = (id: string): number =>
  Array.reduce(
    globalThis.Array.from(id),
    HASH_OFFSET,
    (hash, character) =>
      Math.imul(hash ^ (character.codePointAt(0) ?? 0), HASH_PRIME) >>> 0,
  )

const toPosition = (hue: number): number =>
  Math.min((hue - ARC_START + WHEEL) % WHEEL, ARC_LENGTH)

/** Rounds first and wraps on the arc, so a position just short of its end cannot round onto the reds past it. */
const toHue = (position: number): number =>
  (ARC_START + (Math.round(position) % ARC_LENGTH)) % WHEEL

type Gap = Readonly<{ start: number; length: number }>

/** The arcs between neighbouring positions, sorted ascending, the last wrapping around to the first. */
const gapsBetween = (positions: ReadonlyArray<number>): ReadonlyArray<Gap> =>
  Array.map(positions, (position, index) => {
    const next = Option.getOrElse(
      Array.get(positions, index + 1),
      () => Option.getOrElse(Array.head(positions), () => 0) + ARC_LENGTH,
    )

    return { start: position, length: next - position }
  })

const byLength: Order.Order<Gap> = Order.mapInput(
  Order.Number,
  (gap: Gap) => -gap.length,
)

/**
 * The hue for a new classifier: with none taken, where its id lands on the
 * arc; otherwise the middle of the widest gap between the hues taken, so
 * the next colour is always the most distinct one left.
 */
export const pick = (id: string, taken: ReadonlyArray<number>): number => {
  const positions = pipe(taken, Array.map(toPosition), Array.sort(Order.Number))

  return Option.match(
    Array.head(Array.sort(gapsBetween(positions), byLength)),
    {
      onNone: () => toHue(hashOf(id) % ARC_LENGTH),
      onSome: ({ start, length }) => toHue((start + length / 2) % ARC_LENGTH),
    },
  )
}

type MaybeHued = Readonly<{ id: string; hue?: number }>

/**
 * Hues for classifiers stored before they had one, picked in the order of
 * their ids so the result does not depend on how the rows came back. A
 * classifier that has a hue keeps it.
 */
export const withHues = <Stored extends MaybeHued>(
  stored: ReadonlyArray<Stored>,
): ReadonlyArray<Stored & Readonly<{ hue: number }>> => {
  const taken = Array.getSomes(
    Array.map(stored, ({ hue }) => Option.fromUndefinedOr(hue)),
  )
  const assigned = pipe(
    stored,
    Array.filter(({ hue }) => hue === undefined),
    Array.sort(Order.mapInput(Order.String, ({ id }: Stored) => id)),
    Array.reduce(Record.empty<string, number>(), (hues, { id }) =>
      Record.set(hues, id, pick(id, [...taken, ...Record.values(hues)])),
    ),
  )

  return Array.map(stored, classifier => ({
    ...classifier,
    hue:
      classifier.hue ??
      Option.getOrElse(Record.get(assigned, classifier.id), () => 0),
  }))
}

/** The fraction of the arc between two answers of a list: the golden ratio's, which never lines answers up. */
const GOLDEN_STEP = 0.381966

/** How far along the arc a scale runs from its lowest level to its highest. */
const SCALE_SPREAD = 150

const stepped = (hue: number, distance: number): number =>
  toHue((toPosition(hue) + distance) % ARC_LENGTH)

/** The colour of the answer at `index` of a list of `count`, for a classifier of `tag` with `hue`. */
export const listHue = (
  tag: KindTag,
  hue: number,
  index: number,
  count: number,
): number =>
  tag === 'Score'
    ? stepped(hue, count <= 1 ? 0 : (index / (count - 1)) * SCALE_SPREAD)
    : stepped(hue, index * GOLDEN_STEP * ARC_LENGTH)

const labelsOf = (kind: Kind): ReadonlyArray<string> =>
  Kind.match<ReadonlyArray<string>>(kind, {
    Choice: ({ options }) => Array.map(options, ({ label }) => label),
    Score: ({ levels }) => Array.map(levels, ({ label }) => label),
    YesNo: () => ['yes', 'no'],
  })

/** The colour of one answer of a classifier; one it no longer lists takes the classifier's own. */
export const answerHue = (classifier: Classifier, label: string): number => {
  const labels = labelsOf(classifier.kind)

  return Option.match(
    Array.findFirstIndex(labels, current => current === label),
    {
      onNone: () => classifier.hue,
      onSome: index =>
        listHue(classifier.kind._tag, classifier.hue, index, labels.length),
    },
  )
}
