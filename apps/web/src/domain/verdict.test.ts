import { Option, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import { Kind } from './classifier'
import { Answer, fromOutcome, labelOf, strengthOf } from './verdict'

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
