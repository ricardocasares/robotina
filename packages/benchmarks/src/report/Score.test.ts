import { assert, describe, it } from '@effect/vitest'

import type { DecisionMeasurements, DecisionSuiteRun } from '../domain/Result'
import type { DecisionSuite } from '../domain/Suite'
import { passes, scoreDecisionSuite, scoreReference } from './Score'

const suite: DecisionSuite = {
  id: 'test',
  description: 'Three samples, a choice that skips one, a scale and a yes/no.',
  sweeps: { stateLines: [], questionCounts: [], iterations: 1 },
  questions: {
    area: {
      kind: 'classify',
      instructions: 'Which area?',
      criteria: { sales: null, support: null },
    },
    urgency: {
      kind: 'rate',
      instructions: 'How urgent?',
      criteria: [
        { label: 'low', description: 'low' },
        { label: 'medium', description: 'medium' },
        { label: 'high', description: 'high' },
      ],
    },
    human: { kind: 'probability', instructions: 'Needs a human?' },
  },
  samples: [
    {
      id: 'one',
      state: 'one',
      labels: { area: 'sales', urgency: 'low', human: 'yes' },
    },
    {
      id: 'two',
      state: 'two',
      labels: { area: 'support', urgency: 'high', human: 'no' },
    },
    {
      id: 'off-topic',
      state: 'three',
      labels: { urgency: 'low', human: 'no' },
    },
  ],
}

const pass = (
  sample: string,
  probabilities: Readonly<Record<string, ReadonlyArray<number>>>,
  millis: number,
) => ({
  sample,
  millis,
  inputTokens: 100,
  stateTokens: 50,
  stateTruncated: false,
  probabilities,
})

const firstRound = [
  pass(
    'one',
    { area: [0.9, 0.1], urgency: [0.8, 0.1, 0.1], human: [0.2, 0.8] },
    10,
  ),
  pass(
    'two',
    { area: [0.7, 0.3], urgency: [0.1, 0.7, 0.2], human: [0.9, 0.1] },
    20,
  ),
  pass(
    'off-topic',
    { area: [0.5, 0.5], urgency: [0.1, 0.2, 0.7], human: [0.6, 0.4] },
    30,
  ),
]

const run: DecisionSuiteRun = {
  suite,
  rounds: [firstRound, firstRound],
  stateSweep: [],
  questionSweep: [],
}

const question = (id: string) => {
  const score = scoreDecisionSuite(run).questions.find(item => item.id === id)
  if (score === undefined) throw new Error(`no score for ${id}`)
  return score
}

describe('scoreDecisionSuite', () => {
  it('scores a question only on the samples it applies to', () => {
    const area = question('area')
    assert.strictEqual(area.total, 2)
    assert.strictEqual(area.correct, 1)
    assert.strictEqual(area.accuracy, 0.5)
    assert.strictEqual(area.answers[1]?.actual, 'sales')
    assert.closeTo(area.answers[1]?.confidence ?? 0, 0.7, 1e-9)
  })

  it('counts a scale answer one level off apart from a wrong one', () => {
    const urgency = question('urgency')
    assert.strictEqual(urgency.correct, 1)
    assert.strictEqual(urgency.withinOne, 2)
  })

  it('says what always giving the most common answer would score', () => {
    assert.strictEqual(question('area').baseline, 1)
    assert.strictEqual(question('human').baseline, 2)
  })

  it('reads yes/no through its two options', () => {
    const human = question('human')
    assert.strictEqual(human.correct, 3)
    assert.isUndefined(human.withinOne)
    assert.deepStrictEqual(human.answerCounts, { no: 2, yes: 1 })
  })

  it('counts the answers over every sample, the ones without a label too', () => {
    assert.deepStrictEqual(question('area').answerCounts, {
      sales: 3,
      support: 0,
    })
  })

  it('summarizes the time of every pass and finds no drift in equal rounds', () => {
    const score = scoreDecisionSuite(run)
    assert.strictEqual(score.passMillis.n, 6)
    assert.strictEqual(score.passMillis.p50, 20)
    assert.strictEqual(score.drift, 0)
  })

  it('reports how far the rounds drifted', () => {
    const moved = firstRound.map(item => ({
      ...item,
      probabilities: { ...item.probabilities, area: [0.4, 0.6] },
    }))
    const score = scoreDecisionSuite({
      ...run,
      rounds: [firstRound, moved],
    })
    assert.closeTo(score.drift, 0.5, 1e-9)
  })
})

describe('scoreReference', () => {
  const measurements: DecisionMeasurements = {
    kind: 'decision',
    downloadBytes: 0,
    cold: [],
    suites: [],
    reference: [
      { name: 'close', expected: [0.9, 0.1], actual: [0.88, 0.12] },
      { name: 'flipped', expected: [0.6, 0.4], actual: [0.4, 0.6] },
    ],
  }

  it('measures the distance from the original checkpoint', () => {
    const score = scoreReference(measurements)
    assert.strictEqual(score?.cases, 2)
    assert.closeTo(score?.maxError ?? 0, 0.2, 1e-9)
    assert.strictEqual(score?.flipped, 1)
  })

  it('has nothing to say without cases', () => {
    assert.isUndefined(scoreReference({ ...measurements, reference: [] }))
  })
})

describe('passes', () => {
  it('finds a needle in any case, ignoring what the model reasoned', () => {
    const check = { kind: 'contains', anyOf: ['12 mil'] } as const
    assert.isTrue(passes(check, 'Son 12 MIL pesos'))
    assert.isFalse(passes(check, '<think>12 mil</think>Son 15 mil'))
  })

  it('does not take an echo of the prompt for an answer', () => {
    const check = {
      kind: 'contains',
      anyOf: ['9'],
      noneOf: ['Redactá'],
    } as const
    assert.isTrue(passes(check, 'Abrimos a las 9.'))
    assert.isFalse(passes(check, 'Abrimos a las 9. Redactá la respuesta.'))
  })

  it('reads a JSON object among prose and checks its keys and values', () => {
    const text = 'Claro: {"urgente": true, "motivo": "caída"}'
    assert.isTrue(passes({ kind: 'json', keys: ['motivo'] }, text))
    assert.isTrue(passes({ kind: 'json', equals: { urgente: true } }, text))
    assert.isFalse(passes({ kind: 'json', equals: { urgente: false } }, text))
    assert.isFalse(passes({ kind: 'json', keys: ['otra'] }, text))
    assert.isFalse(passes({ kind: 'json', keys: [] }, 'no hay nada'))
  })

  it('recognises a call of the named tool', () => {
    const call =
      '<tool_call>{"name": "buscar_factura", "arguments": {"numero": "1234"}}</tool_call>'
    assert.isTrue(passes({ kind: 'tool', name: 'buscar_factura' }, call))
    assert.isFalse(passes({ kind: 'tool', name: 'agendar_demo' }, call))
    assert.isFalse(passes({ kind: 'tool', name: 'buscar_factura' }, 'no sé'))
  })
})
