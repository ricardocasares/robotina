import { Option, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import { Kind } from './classifier'
import {
  Answer,
  distribution,
  fromOutcome,
  labelOf,
  maybeConfidence,
  maybeRating,
  strengthOf,
  topLabelOf,
} from './verdict'

const choice = Kind.Choice({ options: [] })
const score = Kind.Score({ levels: [] })
const yesNo = Kind.YesNo({ maybeYes: Option.none(), maybeNo: Option.none() })

describe('fromOutcome', () => {
  it('reads a classify answer for a choice', () => {
    const answer = fromOutcome(
      choice,
      Result.succeed({
        label: 'soporte',
        probabilities: { soporte: 0.8, ventas: 0.2 },
        confidence: 0.6,
      }),
    )
    expect(answer).toEqual(
      Option.some(
        Answer.Choice({
          label: 'soporte',
          probabilities: { soporte: 0.8, ventas: 0.2 },
          confidence: 0.6,
        }),
      ),
    )
  })

  it('reads a rate answer for a scale and a probability for a yes/no', () => {
    expect(
      fromOutcome(
        score,
        Result.succeed({
          rating: 1.4,
          label: 'media',
          probabilities: { baja: 0.2, media: 0.5, alta: 0.3 },
        }),
      ),
    ).toEqual(
      Option.some(
        Answer.Score({
          rating: 1.4,
          label: 'media',
          probabilities: { baja: 0.2, media: 0.5, alta: 0.3 },
          confidence: 0,
        }),
      ),
    )
    expect(fromOutcome(yesNo, Result.succeed({ probability: 0.9 }))).toEqual(
      Option.some(Answer.YesNo({ probability: 0.9 })),
    )
  })

  it('is None for an unanswered decision and for an answer of another kind', () => {
    expect(
      fromOutcome(
        choice,
        Result.fail({
          _tag: 'Unanswered',
          reason: 'Refused',
          description: '',
        }),
      ),
    ).toEqual(Option.none())
    expect(
      fromOutcome(
        choice,
        Result.succeed({ rating: 1, label: 'x', probabilities: { x: 1 } }),
      ),
    ).toEqual(Option.none())
    expect(fromOutcome(yesNo, Result.succeed({ label: 'x' }))).toEqual(
      Option.none(),
    )
  })
})

describe('the chip of an answer', () => {
  it('shows the option with its probability', () => {
    const answer = Answer.Choice({
      label: 'soporte',
      probabilities: { soporte: 0.8, ventas: 0.2 },
      confidence: 0.6,
    })
    expect(labelOf(answer)).toBe('soporte')
    expect(strengthOf(answer)).toBeCloseTo(0.8)
  })

  it('shows yes or no with the probability of that side', () => {
    expect(labelOf(Answer.YesNo({ probability: 0.9 }))).toBe('yes')
    expect(strengthOf(Answer.YesNo({ probability: 0.9 }))).toBeCloseTo(0.9)
    expect(labelOf(Answer.YesNo({ probability: 0.1 }))).toBe('no')
    expect(strengthOf(Answer.YesNo({ probability: 0.1 }))).toBeCloseTo(0.9)
  })
})

const option = (label: string) => ({
  label,
  maybeDescription: Option.none<string>(),
})

describe('topLabelOf', () => {
  it('is the most probable option, whichever label the provider picked', () => {
    expect(
      topLabelOf(
        Answer.Choice({
          label: 'soporte',
          probabilities: { soporte: 0.3, ventas: 0.7 },
          confidence: 0.4,
        }),
      ),
    ).toBe('ventas')
  })

  it('keeps the label on a tie, and without probabilities', () => {
    expect(
      topLabelOf(
        Answer.Choice({
          label: 'ventas',
          probabilities: { soporte: 0.5, ventas: 0.5 },
          confidence: 0,
        }),
      ),
    ).toBe('ventas')
    expect(
      topLabelOf(
        Answer.Choice({ label: 'ventas', probabilities: {}, confidence: 0 }),
      ),
    ).toBe('ventas')
  })

  it('is the most probable level of a scale', () => {
    expect(
      topLabelOf(
        Answer.Score({
          rating: 1.2,
          label: 'media',
          probabilities: { baja: 0.2, media: 0.5, alta: 0.3 },
          confidence: 0.4,
        }),
      ),
    ).toBe('media')
  })

  it('is yes from one half up, no below', () => {
    expect(topLabelOf(Answer.YesNo({ probability: 0.5 }))).toBe('yes')
    expect(topLabelOf(Answer.YesNo({ probability: 0.49 }))).toBe('no')
  })
})

describe('distribution', () => {
  it('lists a choice in the order of its options, whatever order the model answered in', () => {
    const kind = Kind.Choice({
      options: [option('ventas'), option('soporte'), option('contabilidad')],
    })
    const answer = Answer.Choice({
      label: 'soporte',
      probabilities: { contabilidad: 0.1, soporte: 0.6, ventas: 0.3 },
      confidence: 0.5,
    })

    expect(distribution(answer, kind)).toEqual([
      { label: 'ventas', probability: 0.3 },
      { label: 'soporte', probability: 0.6 },
      { label: 'contabilidad', probability: 0.1 },
    ])
  })

  it('lists a scale lowest level first and gives a level the model skipped a probability of 0', () => {
    const kind = Kind.Score({
      levels: [option('baja'), option('media'), option('alta')],
    })
    const answer = Answer.Score({
      rating: 1.7,
      label: 'alta',
      probabilities: { alta: 0.6, baja: 0.1 },
      confidence: 0.3,
    })

    expect(distribution(answer, kind)).toEqual([
      { label: 'baja', probability: 0.1 },
      { label: 'media', probability: 0 },
      { label: 'alta', probability: 0.6 },
    ])
  })

  it('appends a label the kind does not list', () => {
    const kind = Kind.Choice({ options: [option('a'), option('b')] })
    const answer = Answer.Choice({
      label: 'a',
      probabilities: { z: 0.1, b: 0.2, a: 0.7 },
      confidence: 0,
    })

    expect(distribution(answer, kind)).toEqual([
      { label: 'a', probability: 0.7 },
      { label: 'b', probability: 0.2 },
      { label: 'z', probability: 0.1 },
    ])
  })

  it('gives a yes/no as yes then no, with no as 1 - p', () => {
    const [yes, no] = distribution(Answer.YesNo({ probability: 0.8 }), yesNo)

    expect(yes).toEqual({ label: 'yes', probability: 0.8 })
    expect(no?.label).toBe('no')
    expect(no?.probability).toBeCloseTo(0.2)
  })
})

describe('maybeConfidence and maybeRating', () => {
  const chosen = Answer.Choice({
    label: 'a',
    probabilities: { a: 1 },
    confidence: 0.4,
  })
  const rated = Answer.Score({
    rating: 1.5,
    label: 'b',
    probabilities: { b: 1 },
    confidence: 0.7,
  })
  const asked = Answer.YesNo({ probability: 0.9 })

  it('reports the confidence of a choice and of a scale, none for a yes/no', () => {
    expect(maybeConfidence(chosen)).toEqual(Option.some(0.4))
    expect(maybeConfidence(rated)).toEqual(Option.some(0.7))
    expect(maybeConfidence(asked)).toEqual(Option.none())
  })

  it('reports the rating of a scale only', () => {
    expect(maybeRating(rated)).toEqual(Option.some(1.5))
    expect(maybeRating(chosen)).toEqual(Option.none())
    expect(maybeRating(asked)).toEqual(Option.none())
  })
})
