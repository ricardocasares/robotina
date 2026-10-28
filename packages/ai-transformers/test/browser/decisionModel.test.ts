import { Effect, Layer, Schema } from 'effect'
import { Decision, DecisionModel } from 'effect/ai'
import { describe, expect, it } from 'vitest'

import type { DecideRequest, ModelSpec } from '../../src/Protocol'
import { TransformersClient } from '../../src/TransformersClient'
import * as TransformersDecisionModel from '../../src/TransformersDecisionModel'
import * as TransformersEngine from '../../src/TransformersEngine'
import { KEV, MINILM, OPEN_JEV, smokeOnly } from '../../src/testing/models'

/**
 * Decision models end to end: the engine's `decide` on kev (Qwen3 with a
 * pointer head) and open-jev (DeBERTa-v3), and `effect/ai`'s `DecisionModel`
 * on top of it. The ticket and questions are the open-jev README's example.
 * Assertions are loose: they check that distributions are well formed and
 * that clearly steered answers come out right, never exact probabilities.
 */

const message =
  'I was charged twice for the same order and nobody answers my emails. I want my money back now.'

const area = {
  instructions: 'Which product area is the message about?',
  options: ['fees & charges', 'refund & dispute', 'card', 'other'],
}

const sentiment = {
  instructions: 'How positive is the sentiment of this message?',
  options: [
    'very negative',
    'negative',
    'neutral',
    'positive',
    'very positive',
  ],
}

const refund = {
  instructions: 'The customer is asking for a refund.',
  options: ['no', 'yes'],
}

const kev: ModelSpec = { modelId: KEV, task: 'decision' }

const run = <A, E>(effect: Effect.Effect<A, E, TransformersClient>) =>
  Effect.runPromise(
    effect.pipe(Effect.provide(TransformersEngine.layer), Effect.scoped),
  )

const decide = (request: DecideRequest) =>
  Effect.flatMap(TransformersClient, client => client.decide(request))

const sum = (values: ReadonlyArray<number>): number =>
  values.reduce((total, value) => total + value, 0)

const Ticket = Schema.Struct({ subject: Schema.String, body: Schema.String })

const Triage = Decision.make({
  input: Ticket,
  decisions: {
    area: Decision.classify({
      instructions: 'Which product area is the message about?',
      criteria: {
        'fees & charges': 'Unexpected fees, double charges',
        'refund & dispute': 'Getting money back',
        card: 'Card delivery, activation, limits',
        other: '',
      },
    }),
    sentiment: Decision.rate({
      instructions: 'How positive is the sentiment of this message?',
      criteria: [
        'very negative',
        'negative',
        'neutral',
        'positive',
        'very positive',
      ],
    }),
    refund: Decision.probability({
      instructions: 'The customer is asking for a refund.',
    }),
    // kev-0.6b leaves the statement "The customer praises the service." near
    // 0.5 for this message but answers the question form; open-jev takes both.
    praise: Decision.probability({
      instructions: 'Does the customer praise the service?',
    }),
  },
})

const ticket = { subject: 'Double charge', body: message }

const triage = (model: TransformersDecisionModel.Model) =>
  Effect.runPromise(
    DecisionModel.decide(Triage, { input: ticket }).pipe(
      Effect.provide(
        TransformersDecisionModel.layer({ model }).pipe(
          Layer.provide(TransformersEngine.layer),
        ),
      ),
    ),
  )

describe('decide without a decision model', () => {
  it('rejects a repository whose configuration has no decision section', async () => {
    const error = await run(
      decide({
        model: { modelId: MINILM, task: 'decision' },
        state: message,
        questions: [refund],
        options: {},
      }).pipe(Effect.flip),
    )
    expect(error.reason).toBe('UnsupportedModel')
    expect(error.detail).toContain('"kev"')
  })
})

describe.skipIf(smokeOnly())('decide on kev', () => {
  it('scores every question in one pass with well-formed distributions', async () => {
    const response = await run(
      decide({
        model: kev,
        state: message,
        questions: [area, sentiment, refund],
        options: {},
      }),
    )
    expect(response.probabilities.map(group => group.length)).toEqual([4, 5, 2])
    for (const group of response.probabilities) {
      expect(sum(group)).toBeCloseTo(1, 9)
      for (const probability of group) {
        expect(probability).toBeGreaterThanOrEqual(0)
        expect(probability).toBeLessThanOrEqual(1)
      }
    }
    expect(response.stateTruncated).toBe(false)
    expect(response.inputTokens).toBeGreaterThan(response.stateTokens)
    const [, levels, answer] = response.probabilities
    expect(answer?.[1]).toBeGreaterThan(0.5)
    // Most of the sentiment mass sits on the two negative levels.
    expect((levels?.[0] ?? 0) + (levels?.[1] ?? 0)).toBeGreaterThan(0.5)
  })

  it('answers a question the same whether it is asked alone or packed', async () => {
    const [packed, alone] = await run(
      Effect.all([
        decide({
          model: kev,
          state: message,
          questions: [area, refund],
          options: {},
        }),
        decide({
          model: kev,
          state: message,
          questions: [refund],
          options: {},
        }),
      ]),
    )
    // Each kev question sees only the state and itself; fp16 adds noise.
    expect(packed.probabilities[1]?.[1]).toBeCloseTo(
      alone.probabilities[0]?.[1] ?? -1,
      2,
    )
  })

  it('cuts a long state, or fails under truncation: error', async () => {
    const options = { maxStateTokens: 4 }
    const cut = await run(
      decide({ model: kev, state: message, questions: [refund], options }),
    )
    expect(cut.stateTokens).toBe(4)
    expect(cut.stateTruncated).toBe(true)
    const error = await run(
      decide({
        model: kev,
        state: message,
        questions: [refund],
        options: { ...options, truncation: 'error' },
      }).pipe(Effect.flip),
    )
    expect(error.reason).toBe('UnsupportedInput')
  })

  it('refuses to embed text', async () => {
    const error = await run(
      Effect.flatMap(TransformersClient, client =>
        client.embed({
          model: kev,
          inputs: ['hello'],
          pooling: 'mean',
          normalize: true,
        }),
      ).pipe(Effect.flip),
    )
    expect(error.reason).toBe('UnsupportedModel')
  })

  it('answers an effect/ai decision definition', async () => {
    const { answers, usage } = await triage('kev-0.6b')
    expect(answers.refund.probability).toBeGreaterThan(0.5)
    expect(answers.praise.probability).toBeLessThan(0.5)
    expect(['fees & charges', 'refund & dispute']).toContain(answers.area.label)
    expect(answers.sentiment.rating).toBeLessThan(2)
    expect(['very negative', 'negative']).toContain(answers.sentiment.label)
    expect(usage.inputTokens).toBeGreaterThan(0)
    expect(usage.outputTokens).toBe(0)
  })
})

describe.skipIf(smokeOnly())('decide on open-jev', () => {
  it('answers an effect/ai decision definition', async () => {
    const { answers } = await Effect.runPromise(
      DecisionModel.decide(Triage, { input: ticket }).pipe(
        Effect.provide(
          TransformersDecisionModel.layer({
            model: OPEN_JEV,
            config: { dtype: 'q4f16' },
          }).pipe(Layer.provide(TransformersEngine.layer)),
        ),
      ),
    )
    expect(answers.refund.probability).toBeGreaterThan(0.5)
    expect(answers.praise.probability).toBeLessThan(0.5)
    expect(['fees & charges', 'refund & dispute']).toContain(answers.area.label)
    expect(answers.sentiment.rating).toBeLessThan(2)
    expect(
      Object.values(answers.area.probabilities).reduce((a, b) => a + b, 0),
    ).toBeCloseTo(1, 6)
  })
})
