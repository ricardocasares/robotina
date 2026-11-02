import { Decision } from 'effect/ai'

import { assert, describe, it } from '@effect/vitest'

import * as DecisionQuestions from './DecisionQuestions'

const department = Decision.classify({
  instructions: 'Which team should handle this?',
  criteria: {
    billing: 'Charges, refunds, invoices',
    technical: '',
    sales: 'Pricing',
  },
})

const sentiment = Decision.rate({
  instructions: 'How positive is the message?',
  criteria: ['negative', 'neutral', 'positive'],
})

const refund = Decision.probability({
  instructions: 'The customer asks for a refund.',
})

const urgent = Decision.probability({
  instructions: 'The message is time-sensitive.',
  criteria: { false: 'It can wait', true: 'It needs action now' },
})

describe('DecisionQuestions', () => {
  describe('render', () => {
    it('writes strings and numbers as they are and null as nothing', () => {
      assert.strictEqual(
        DecisionQuestions.render('I was charged twice.'),
        'I was charged twice.',
      )
      assert.strictEqual(DecisionQuestions.render(1.5), '1.5')
      assert.strictEqual(DecisionQuestions.render(null), '')
    })

    // Expected texts follow kev/api.py `render` (github.com/jaredpalmer/kev),
    // which kev's TypeSafe-compatible server applies to request states.
    it('writes object fields as key: value lines, booleans as Python does', () => {
      assert.strictEqual(
        DecisionQuestions.render({
          subject: 'Refund',
          body: 'Charged twice',
          urgent: false,
          count: 2,
          note: null,
        }),
        'subject: Refund\nbody: Charged twice\nurgent: False\ncount: 2\nnote: ',
      )
    })

    it('indents nested containers under their key', () => {
      assert.strictEqual(
        DecisionQuestions.render({
          ticket: { subject: 'Refund', tags: ['billing', 'urgent'] },
          history: [
            { from: 'agent', text: 'hi' },
            { from: 'user', text: 'help' },
          ],
        }),
        [
          'ticket:',
          '  subject: Refund',
          '  tags:',
          '    - billing',
          '    - urgent',
          'history:',
          '  - from: agent',
          '    text: hi',
          '  - from: user',
          '    text: help',
        ].join('\n'),
      )
    })

    it('writes nested arrays inline after their dash', () => {
      assert.strictEqual(
        DecisionQuestions.render([['a', 'b'], 'c']),
        '- - a\n  - b\n- c',
      )
    })
  })

  describe('toQuestions', () => {
    it('turns each decision kind into option texts', () => {
      assert.deepStrictEqual(
        DecisionQuestions.toQuestions({
          department,
          sentiment,
          refund,
          urgent,
        }),
        [
          {
            instructions: 'Which team should handle this?',
            options: [
              'billing: Charges, refunds, invoices',
              'technical',
              'sales: Pricing',
            ],
          },
          {
            instructions: 'How positive is the message?',
            options: ['negative', 'neutral', 'positive'],
          },
          {
            instructions: 'The customer asks for a refund.',
            options: ['no', 'yes'],
          },
          {
            instructions: 'The message is time-sensitive.',
            options: ['no: It can wait', 'yes: It needs action now'],
          },
        ],
      )
    })

    it('renders structured instructions and descriptions as kev does', () => {
      const severity = Decision.rate({
        instructions: { task: 'Rate the severity', scale: ['low', 'high'] },
        criteria: [
          'low',
          { label: 'high', description: { impact: 'many customers' } },
        ],
      })
      const team = Decision.classify({
        instructions: 'Which team?',
        criteria: {
          billing: { handles: ['refunds', 'invoices'] },
          sales: null,
        },
      })
      assert.deepStrictEqual(
        DecisionQuestions.toQuestions({ severity, team }),
        [
          {
            instructions: 'task: Rate the severity\nscale:\n  - low\n  - high',
            options: ['low', 'impact: many customers'],
          },
          {
            instructions: 'Which team?',
            options: ['billing: handles:\n  - refunds\n  - invoices', 'sales'],
          },
        ],
      )
    })
  })

  describe('toAnswer', () => {
    it('classifies with the most likely label and keys the distribution by label', () => {
      const answer = DecisionQuestions.toAnswer(department, [0.2, 0.7, 0.1])
      assert.deepStrictEqual(answer, {
        _tag: 'Classify',
        label: 'technical',
        probabilities: { billing: 0.2, technical: 0.7, sales: 0.1 },
        confidence: (0.7 - 1 / 3) / (1 - 1 / 3),
      })
    })

    it('takes the first label on ties', () => {
      const answer = DecisionQuestions.toAnswer(department, [0.4, 0.4, 0.2])
      assert.strictEqual(answer._tag === 'Classify' && answer.label, 'billing')
    })

    it('rates with the expected level', () => {
      const answer = DecisionQuestions.toAnswer(sentiment, [0.5, 0.5, 0])
      assert.deepStrictEqual(answer, {
        _tag: 'Rate',
        rating: 0.5,
        probabilities: { negative: 0.5, neutral: 0.5, positive: 0 },
        // Mode 0, E|level - mode| = 0.5, uniform spread 2/3.
        confidence: 0.25,
      })
    })

    it('keeps the expected level on the scale despite rounding', () => {
      const answer = DecisionQuestions.toAnswer(sentiment, [
        0,
        1e-17,
        1 + 1e-15,
      ])
      assert.strictEqual(answer._tag === 'Rate' && answer.rating, 2)
    })

    it('answers a probability with p(yes)', () => {
      assert.deepStrictEqual(DecisionQuestions.toAnswer(refund, [0.1, 0.9]), {
        _tag: 'Probability',
        probability: 0.9,
      })
    })

    it('leaves a short distribution for validation to reject', () => {
      const answer = DecisionQuestions.toAnswer(department, [1])
      assert.isTrue(
        answer._tag === 'Classify' &&
          answer.probabilities !== undefined &&
          Number.isNaN(answer.probabilities['sales']),
      )
    })
  })

  describe('confidence', () => {
    it('is 0 for a uniform and 1 for a certain choice', () => {
      assert.strictEqual(
        DecisionQuestions.choiceConfidence([0.25, 0.25, 0.25, 0.25]),
        0,
      )
      assert.strictEqual(DecisionQuestions.choiceConfidence([0, 1, 0]), 1)
      assert.strictEqual(DecisionQuestions.choiceConfidence([1]), 1)
    })

    it('is 0 for a uniform and 1 for a certain score', () => {
      assert.strictEqual(
        DecisionQuestions.scoreConfidence([0.2, 0.2, 0.2, 0.2, 0.2]),
        0,
      )
      assert.strictEqual(DecisionQuestions.scoreConfidence([0, 0, 1]), 1)
      assert.strictEqual(DecisionQuestions.scoreConfidence([0.5, 0, 0.5]), 0)
    })
  })

  it('keys answers like the decisions', () => {
    const answers = DecisionQuestions.toAnswers({ refund, urgent }, [
      [0.3, 0.7],
      [0.6, 0.4],
    ])
    assert.deepStrictEqual(answers, {
      refund: { _tag: 'Probability', probability: 0.7 },
      urgent: { _tag: 'Probability', probability: 0.4 },
    })
  })
})
