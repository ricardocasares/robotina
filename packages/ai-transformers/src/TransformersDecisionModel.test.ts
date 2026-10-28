import { Context, Effect, Layer, Ref, Schema } from 'effect'
import { Model as AiModel, Decision, DecisionModel } from 'effect/ai'

import { assert, describe, it } from '@effect/vitest'

import type { DecideRequest } from './Protocol'
import { TransformersClient } from './TransformersClient'
import * as TransformersDecisionModel from './TransformersDecisionModel'
import { transformersError } from './TransformersError'
import * as FakeClient from './testing/FakeClient'

const KEV = 'onnx-community/kev-0.6b-ONNX'

const Ticket = Schema.Struct({ subject: Schema.String, body: Schema.String })

const Triage = Decision.make({
  input: Ticket,
  decisions: {
    department: Decision.classify({
      instructions: 'Which team should handle this?',
      criteria: { billing: 'Charges and refunds', technical: 'Bugs' },
    }),
    sentiment: Decision.rate({
      instructions: 'How positive is the message?',
      criteria: ['negative', 'neutral', 'positive'],
    }),
    refund: Decision.probability({
      instructions: 'The customer asks for a refund.',
      criteria: { false: 'No refund', true: 'Wants money back' },
    }),
  },
})

const ticket = {
  subject: 'Charged twice',
  body: 'I want my money back.',
}

/** Scripted distributions, one per question, in question order. */
const distributions = [
  [0.8, 0.2],
  [0.7, 0.2, 0.1],
  [0.1, 0.9],
]

const script: FakeClient.Script = {
  generate: () => [],
  decide: (request: DecideRequest) => {
    switch (request.model.modelId) {
      case 'broken':
        return transformersError('UnsupportedInput', { detail: 'too long' })
      case 'short':
        return {
          probabilities: [[1], [1], [1]],
          inputTokens: 1,
          stateTokens: 1,
          stateTruncated: false,
        }
      default:
        return {
          probabilities: distributions,
          inputTokens: 42,
          stateTokens: 12,
          stateTruncated: false,
        }
    }
  },
}

class Fake extends Context.Service<Fake, FakeClient.FakeClient>()(
  'test/Fake',
) {}

/** Runs the effect against a fresh fake client, also exposed as `Fake`. */
const withFake = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.flatMap(FakeClient.make(script), fake =>
    self.pipe(
      Effect.provideService(TransformersClient, fake.client),
      Effect.provideService(Fake, fake),
    ),
  )

const decideRequests = Effect.gen(function* () {
  const fake = yield* Fake
  const requests = yield* Ref.get(fake.requests)
  return requests.flatMap(request =>
    request._tag === 'Decide' ? [request.request] : [],
  )
})

describe('TransformersDecisionModel', () => {
  it.effect('answers every decision of a definition in one request', () =>
    Effect.gen(function* () {
      const { answers, usage } = yield* DecisionModel.decide(Triage, {
        input: ticket,
      })
      assert.strictEqual(answers.department.label, 'billing')
      assert.strictEqual(answers.department.probabilities.billing, 0.8)
      assert.closeTo(answers.department.confidence ?? -1, 0.6, 1e-12)
      assert.closeTo(answers.sentiment.rating, 0.4, 1e-12)
      assert.strictEqual(answers.sentiment.label, 'negative')
      assert.strictEqual(answers.refund.probability, 0.9)
      assert.strictEqual(usage.inputTokens, 42)
      assert.strictEqual(usage.outputTokens, 0)
      assert.strictEqual((yield* decideRequests).length, 1)
    }).pipe(
      Effect.provide(TransformersDecisionModel.layer({ model: 'kev-0.6b' })),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('sends the rendered state, the questions and the options', () =>
    Effect.gen(function* () {
      yield* DecisionModel.decide(Triage, { input: ticket })
      const [request] = yield* decideRequests
      assert.deepStrictEqual(request, {
        model: { modelId: KEV, task: 'decision', dtype: 'q4' },
        state: 'subject: Charged twice\nbody: I want my money back.',
        questions: [
          {
            instructions: 'Which team should handle this?',
            options: ['billing: Charges and refunds', 'technical: Bugs'],
          },
          {
            instructions: 'How positive is the message?',
            options: ['negative', 'neutral', 'positive'],
          },
          {
            instructions: 'The customer asks for a refund.',
            options: ['no: No refund', 'yes: Wants money back'],
          },
        ],
        options: { maxStateTokens: 128, truncation: 'error' },
      })
    }).pipe(
      Effect.provide(
        TransformersDecisionModel.layer({
          model: 'kev-0.6b',
          config: { dtype: 'q4', maxStateTokens: 128, truncation: 'error' },
        }),
      ),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('renders the state with renderState and applies overrides', () =>
    Effect.gen(function* () {
      yield* DecisionModel.decide(Triage, { input: ticket }).pipe(
        TransformersDecisionModel.withConfigOverride({ temperature: 2 }),
      )
      const [request] = yield* decideRequests
      assert.strictEqual(request?.state, 'Charged twice')
      assert.deepStrictEqual(request?.options, {
        temperature: 2,
        maxLength: 64,
      })
    }).pipe(
      Effect.provide(
        TransformersDecisionModel.layer({
          model: 'some/decision-model',
          config: {
            maxLength: 64,
            renderState: state =>
              Schema.decodeUnknownSync(Ticket)(state).subject,
          },
        }),
      ),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('keeps the model resident while the layer lives', () =>
    Effect.gen(function* () {
      const fake = yield* Fake
      const handles = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            TransformersDecisionModel.layer({ model: 'open-jev' }),
          )
          yield* Effect.yieldNow
          yield* Effect.yieldNow
          return yield* Ref.get(fake.openHandles)
        }),
      )
      assert.strictEqual(handles, 1)
      yield* Effect.yieldNow
      assert.strictEqual(yield* Ref.get(fake.openHandles), 0)
      const loads = yield* Ref.get(fake.loads)
      assert.deepStrictEqual(loads[0], {
        modelId: TransformersDecisionModel.models['open-jev'],
        task: 'decision',
      })
    }).pipe(withFake, Effect.scoped),
  )

  it.effect('maps engine failures to AiError', () =>
    Effect.gen(function* () {
      const error = yield* DecisionModel.decide(Triage, {
        input: ticket,
      }).pipe(Effect.flip)
      assert.strictEqual(error._tag, 'AiError')
      assert.strictEqual(error.module, 'TransformersDecisionModel')
      assert.strictEqual(error.method, 'decide')
      assert.strictEqual(error.reason._tag, 'InvalidRequestError')
    }).pipe(
      Effect.provide(TransformersDecisionModel.layer({ model: 'broken' })),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('rejects distributions that do not cover the options', () =>
    Effect.gen(function* () {
      const error = yield* DecisionModel.decide(Triage, {
        input: ticket,
      }).pipe(Effect.flip)
      assert.strictEqual(error.reason._tag, 'InvalidOutputError')
    }).pipe(
      Effect.provide(TransformersDecisionModel.layer({ model: 'short' })),
      withFake,
      Effect.scoped,
    ),
  )

  it.effect('model exposes provider and model names', () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* AiModel.ProviderName, 'transformers')
      assert.strictEqual(yield* AiModel.ModelName, 'kev-0.6b')
    }).pipe(
      Effect.provide(TransformersDecisionModel.model('kev-0.6b')),
      withFake,
      Effect.scoped,
    ),
  )

  it('resolves aliases and passes other ids through', () => {
    assert.strictEqual(
      TransformersDecisionModel.resolveModel('kev-4b'),
      'onnx-community/kev-4b-ONNX',
    )
    assert.strictEqual(
      TransformersDecisionModel.resolveModel('me/model'),
      'me/model',
    )
    assert.strictEqual(
      TransformersDecisionModel.resolveModel('toString'),
      'toString',
    )
  })
})
