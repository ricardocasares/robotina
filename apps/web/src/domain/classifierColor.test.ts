import { Array, Option, Order, pipe } from 'effect'
import { describe, expect, it } from 'vitest'

import { type Classifier, Kind } from './classifier'
import * as ClassifierColor from './classifierColor'

const WHEEL = 360

const FIRST_EXCLUDED_HUE = 5

const LAST_EXCLUDED_HUE = 44

const MIN_GAP = 15

const ARC_START = 45

const ARC_LENGTH = 320

const SCALE_SPREAD = 150

const distanceBetween = (a: number, b: number): number => {
  const apart = Math.abs(a - b) % WHEEL

  return Math.min(apart, WHEEL - apart)
}

const isExcluded = (hue: number): boolean =>
  hue >= FIRST_EXCLUDED_HUE && hue <= LAST_EXCLUDED_HUE

const isOnWheel = (hue: number): boolean =>
  Number.isInteger(hue) && hue >= 0 && hue < WHEEL

/** Every hue a classifier can have: the whole wheel but the reds. */
const NON_RED_HUES: ReadonlyArray<number> = Array.filter(
  Array.range(0, WHEEL - 1),
  hue => !isExcluded(hue),
)

/** A spread of base hues, the last of them close to the end of the arc so a ramp from it wraps. */
const BASE_HUES: ReadonlyArray<number> = [
  0, 3, 45, 90, 135, 180, 225, 270, 315, 340, 359,
]

const ids = (count: number): ReadonlyArray<string> =>
  Array.makeBy(count, index => `classifier-${index}`)

const optionOf = (label: string) => ({
  label,
  maybeDescription: Option.none<string>(),
})

const choiceOf = (labels: ReadonlyArray<string>): Kind =>
  Kind.Choice({ options: Array.map(labels, optionOf) })

const scoreOf = (labels: ReadonlyArray<string>): Kind =>
  Kind.Score({ levels: Array.map(labels, optionOf) })

const yesNo: Kind = Kind.YesNo({
  maybeYes: Option.none<string>(),
  maybeNo: Option.none<string>(),
})

const labelsOf = (count: number): ReadonlyArray<string> =>
  Array.makeBy(count, index => `answer-${index}`)

const classifierOf = (kind: Kind, hue = 200, id = 'area'): Classifier => ({
  id,
  name: 'Área',
  question: 'Which area is this about?',
  kind,
  hue,
  isEnabled: true,
  showsInChat: true,
  version: 1,
  updatedAt: 0,
})

const KINDS: ReadonlyArray<Kind> = [
  choiceOf(['ventas', 'soporte', 'contabilidad']),
  scoreOf(['baja', 'media', 'alta', 'urgente']),
  yesNo,
]

const labelsInOrder = (kind: Kind): ReadonlyArray<string> =>
  Kind.match<ReadonlyArray<string>>(kind, {
    Choice: ({ options }) => Array.map(options, ({ label }) => label),
    Score: ({ levels }) => Array.map(levels, ({ label }) => label),
    YesNo: () => ['yes', 'no'],
  })

const answerHuesOf = (classifier: Classifier): ReadonlyArray<number> =>
  Array.map(labelsInOrder(classifier.kind), label =>
    ClassifierColor.answerHue(classifier, label),
  )

const pairsApart = (
  hues: ReadonlyArray<number>,
  gap: number,
): ReadonlyArray<boolean> =>
  Array.flatMap(hues, (hue, index) =>
    Array.map(
      Array.drop(hues, index + 1),
      other => distanceBetween(hue, other) >= gap,
    ),
  )

const toPosition = (hue: number): number => (hue - ARC_START + WHEEL) % WHEEL

/** Picks `count` hues one after the other, each avoiding those before it. */
const pickedInARow = (count: number): ReadonlyArray<number> =>
  Array.reduce(
    Array.makeBy(count, index => `classifier-${index}`),
    Array.empty<number>(),
    (taken, id) => [...taken, ClassifierColor.pick(id, taken)],
  )

describe('pick', () => {
  it('is the same every time for the same id and the same hues taken', () => {
    const taken = [100, 200, 300]

    expect(ClassifierColor.pick('area', taken)).toBe(
      ClassifierColor.pick('area', taken),
    )
    expect(ClassifierColor.pick('area', [])).toBe(
      ClassifierColor.pick('area', []),
    )
  })

  it('does not depend on the order the taken hues are listed in', () => {
    const taken = [310, 70, 190, 250, 120]

    Array.forEach(ids(20), id =>
      expect(ClassifierColor.pick(id, Array.reverse(taken))).toBe(
        ClassifierColor.pick(id, taken),
      ),
    )
    expect(ClassifierColor.pick('area', Array.sort(taken, Order.Number))).toBe(
      ClassifierColor.pick('area', taken),
    )
  })

  it('lands where the id says when nothing is taken, and tells ids apart, mostly', () => {
    const hues = Array.map(ids(100), id => ClassifierColor.pick(id, []))

    expect(Array.dedupe(hues).length).toBeGreaterThan(60)
    expect(ClassifierColor.pick('area', [])).not.toBe(
      ClassifierColor.pick('urgent', []),
    )
  })

  it('is a whole number on the wheel, never in the reds, whatever the id', () => {
    const hues = Array.map(ids(1000), id => ClassifierColor.pick(id, []))

    expect(Array.every(hues, isOnWheel)).toBe(true)
    expect(Array.some(hues, isExcluded)).toBe(false)
  })

  it('keeps twelve in a row at least 15 degrees apart', () => {
    Array.forEach(ids(30), seed => {
      const hues = Array.reduce(
        Array.makeBy(12, index => `${seed}-${index}`),
        Array.empty<number>(),
        (taken, id) => [...taken, ClassifierColor.pick(id, taken)],
      )

      expect(hues).toHaveLength(12)
      expect(Array.every(pairsApart(hues, MIN_GAP), Boolean)).toBe(true)
    })
    expect(Array.every(pairsApart(pickedInARow(12), MIN_GAP), Boolean)).toBe(
      true,
    )
  })

  it('never lands in the reds, however many are taken', () => {
    const hues = pickedInARow(40)

    expect(Array.every(hues, isOnWheel)).toBe(true)
    expect(Array.some(hues, isExcluded)).toBe(false)
  })

  it('goes to the middle of the widest gap left', () => {
    expect(ClassifierColor.pick('area', [45, 125, 205])).toBe(285)
    expect(ClassifierColor.pick('area', [285, 45, 125])).toBe(205)
  })

  it('moves away from a hue that is taken', () => {
    Array.forEach(ids(50), id => {
      const first = ClassifierColor.pick(id, [])
      const second = ClassifierColor.pick(id, [first])

      expect(distanceBetween(first, second)).toBeGreaterThanOrEqual(100)
    })
  })
})

describe('withHues', () => {
  it('keeps the hues that exist', () => {
    const stored = [
      { id: 'a', hue: 100 },
      { id: 'b', hue: 250 },
    ]

    expect(ClassifierColor.withHues(stored)).toEqual(stored)
  })

  it('fills the missing ones, outside the reds, away from the taken', () => {
    const [first, second, third] = ClassifierColor.withHues([
      { id: 'a', hue: 100 },
      { id: 'b' },
      { id: 'c' },
    ])

    expect(first?.hue).toBe(100)

    Array.forEach([second?.hue ?? -1, third?.hue ?? -1], hue => {
      expect(isOnWheel(hue)).toBe(true)
      expect(isExcluded(hue)).toBe(false)
      expect(distanceBetween(hue, 100)).toBeGreaterThanOrEqual(MIN_GAP)
    })
    expect(
      distanceBetween(second?.hue ?? -1, third?.hue ?? -1),
    ).toBeGreaterThanOrEqual(MIN_GAP)
  })

  it('fills them the same way whatever order the rows come in', () => {
    const rows = [{ id: 'c' }, { id: 'a' }, { id: 'd', hue: 300 }, { id: 'b' }]
    const hueById = (
      stored: ReadonlyArray<Readonly<{ id: string; hue?: number }>>,
    ): ReadonlyArray<readonly [string, number]> =>
      pipe(
        ClassifierColor.withHues(stored),
        Array.map(({ id, hue }) => [id, hue] as const),
        Array.sort(
          Order.mapInput(
            Order.String,
            (entry: readonly [string, number]) => entry[0],
          ),
        ),
      )

    expect(hueById(Array.reverse(rows))).toEqual(hueById(rows))
    expect(hueById([rows[2]!, rows[3]!, rows[0]!, rows[1]!])).toEqual(
      hueById(rows),
    )
  })

  it('gives rows without a hue hues of their own, outside the reds', () => {
    const filled = ClassifierColor.withHues(Array.map(ids(12), id => ({ id })))
    const hues = Array.map(filled, ({ hue }) => hue)

    expect(Array.dedupe(hues)).toHaveLength(12)
    expect(Array.every(hues, isOnWheel)).toBe(true)
    expect(Array.some(hues, isExcluded)).toBe(false)
    expect(Array.every(pairsApart(hues, MIN_GAP), Boolean)).toBe(true)
  })

  it('keeps the other fields of a row', () => {
    const [row] = ClassifierColor.withHues([{ id: 'a', name: 'Área' }])

    expect(row?.name).toBe('Área')
  })

  it('does nothing to an empty list', () => {
    expect(ClassifierColor.withHues([])).toEqual([])
  })
})

describe('listHue', () => {
  it('gives the first answer the hue of the classifier, for every kind', () => {
    Array.forEach(BASE_HUES, hue =>
      Array.forEach(['Choice', 'Score', 'YesNo'] as const, tag =>
        expect(ClassifierColor.listHue(tag, hue, 0, 4)).toBe(hue),
      ),
    )
  })

  it('puts a lone level of a scale on the hue of the classifier', () => {
    expect(ClassifierColor.listHue('Score', 200, 0, 1)).toBe(200)
  })

  it('does not depend on how many answers follow in a list that is not a scale', () => {
    Array.forEach(Array.range(0, 5), index =>
      expect(ClassifierColor.listHue('Choice', 200, index, 6)).toBe(
        ClassifierColor.listHue('Choice', 200, index, 9),
      ),
    )
  })
})

describe('answerHue', () => {
  it('gives the first answer the hue of the classifier, whatever the kind', () => {
    Array.forEach(BASE_HUES, hue =>
      Array.forEach(KINDS, kind => {
        const classifier = classifierOf(kind, hue)
        const [first] = labelsInOrder(kind)

        expect(ClassifierColor.answerHue(classifier, first ?? '')).toBe(hue)
      }),
    )
  })

  it('is the same on every call', () => {
    Array.forEach(KINDS, kind => {
      const classifier = classifierOf(kind)

      expect(answerHuesOf(classifier)).toEqual(answerHuesOf(classifier))
    })
  })

  it('keeps the answers of a choice at least 15 degrees apart, from two to eight options', () => {
    Array.forEach(BASE_HUES, hue =>
      Array.forEach(Array.range(2, 8), count => {
        const hues = answerHuesOf(classifierOf(choiceOf(labelsOf(count)), hue))

        expect(hues).toHaveLength(count)
        expect(Array.every(pairsApart(hues, MIN_GAP), Boolean)).toBe(true)
      }),
    )
  })

  it('runs a scale as a ramp along the arc: distinct, in order, over 150 degrees', () => {
    Array.forEach(BASE_HUES, hue =>
      Array.forEach(Array.range(2, 6), count => {
        const hues = answerHuesOf(classifierOf(scoreOf(labelsOf(count)), hue))
        const offsets = Array.map(hues, current => {
          const apart = toPosition(current) - toPosition(hue)

          return apart >= 0 ? apart : apart + ARC_LENGTH
        })

        expect(Array.dedupe(hues)).toHaveLength(count)
        expect(offsets[0]).toBe(0)
        expect(
          Array.every(
            Array.zip(offsets, Array.drop(offsets, 1)),
            ([before, after]) => after > before,
          ),
        ).toBe(true)
        expect(offsets[count - 1]).toBeGreaterThanOrEqual(SCALE_SPREAD - 1)
        expect(offsets[count - 1]).toBeLessThanOrEqual(SCALE_SPREAD + 1)
      }),
    )
  })

  it('wraps the ramp of a scale around the end of the arc without touching the reds', () => {
    const hues = answerHuesOf(classifierOf(scoreOf(labelsOf(5)), 340))

    expect(hues[0]).toBe(340)
    expect(Array.dedupe(hues)).toHaveLength(5)
    expect(Array.some(hues, isExcluded)).toBe(false)
    expect(Array.some(hues, hue => hue < 340)).toBe(true)
  })

  it('tells yes and no apart', () => {
    Array.forEach(NON_RED_HUES, hue => {
      const classifier = classifierOf(yesNo, hue)

      expect(ClassifierColor.answerHue(classifier, 'yes')).toBe(hue)
      expect(ClassifierColor.answerHue(classifier, 'no')).not.toBe(
        ClassifierColor.answerHue(classifier, 'yes'),
      )
      expect(
        distanceBetween(
          ClassifierColor.answerHue(classifier, 'yes'),
          ClassifierColor.answerHue(classifier, 'no'),
        ),
      ).toBeGreaterThanOrEqual(MIN_GAP)
    })
  })

  it('gives an answer the classifier no longer lists the hue of the classifier', () => {
    Array.forEach(KINDS, kind =>
      Array.forEach(BASE_HUES, hue =>
        expect(
          ClassifierColor.answerHue(classifierOf(kind, hue), 'retirada'),
        ).toBe(hue),
      ),
    )
  })

  it('leaves the answers alone when one is appended to a choice', () => {
    Array.forEach(BASE_HUES, hue => {
      const before = classifierOf(choiceOf(['ventas', 'soporte']), hue)
      const after = classifierOf(
        choiceOf(['ventas', 'soporte', 'contabilidad']),
        hue,
      )

      expect(ClassifierColor.answerHue(after, 'ventas')).toBe(
        ClassifierColor.answerHue(before, 'ventas'),
      )
      expect(ClassifierColor.answerHue(after, 'soporte')).toBe(
        ClassifierColor.answerHue(before, 'soporte'),
      )
      expect(ClassifierColor.answerHue(after, 'contabilidad')).not.toBe(
        ClassifierColor.answerHue(after, 'ventas'),
      )
    })
  })

  it('gives an answer the colour of its place, so a moved answer changes colour', () => {
    const before = classifierOf(choiceOf(['ventas', 'soporte']))
    const after = classifierOf(choiceOf(['soporte', 'ventas']))

    expect(ClassifierColor.answerHue(after, 'soporte')).toBe(
      ClassifierColor.answerHue(before, 'ventas'),
    )
    expect(ClassifierColor.answerHue(after, 'ventas')).toBe(
      ClassifierColor.answerHue(before, 'soporte'),
    )
  })

  it('does not depend on the name, the question, the flags or the id of the classifier', () => {
    const area = classifierOf(choiceOf(['ventas', 'soporte']))
    const edited: Classifier = {
      ...area,
      id: 'other',
      name: 'Otro',
      question: 'Another question?',
      isEnabled: false,
      showsInChat: false,
      version: 4,
    }

    Array.forEach(['ventas', 'soporte'], label =>
      expect(ClassifierColor.answerHue(edited, label)).toBe(
        ClassifierColor.answerHue(area, label),
      ),
    )
  })

  it('never lands in the reds, for every base hue and every kind', () => {
    const hues = Array.flatMap(NON_RED_HUES, hue =>
      Array.flatMap(KINDS, kind => [
        ...answerHuesOf(classifierOf(kind, hue)),
        ClassifierColor.answerHue(classifierOf(kind, hue), 'retirada'),
      ]),
    )
    const wide = Array.flatMap(NON_RED_HUES, hue =>
      Array.flatMap(
        [
          choiceOf(labelsOf(8)),
          choiceOf(labelsOf(20)),
          scoreOf(labelsOf(2)),
          scoreOf(labelsOf(9)),
        ],
        kind => answerHuesOf(classifierOf(kind, hue)),
      ),
    )

    expect(hues.length).toBeGreaterThan(NON_RED_HUES.length * 10)
    expect(Array.every([...hues, ...wide], isOnWheel)).toBe(true)
    expect(Array.some([...hues, ...wide], isExcluded)).toBe(false)
  })
})
