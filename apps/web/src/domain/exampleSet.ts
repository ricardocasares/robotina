import { Array, Option, pipe } from 'effect'

import { type Classifier, Kind } from './classifier'
import * as ClassifierColor from './classifierColor'
import { Target } from './classifierFilter'
import * as ClassifierTest from './classifierTest'
import type { TestCase } from './classifierTest'

/**
 * A ready-made set to look around with: a fictional paper company, one
 * classifier of each kind and a handful of tests for each, every answer
 * covered. The ids are fixed, so loading the set twice replaces it rather
 * than doubling it.
 */

/** Saved as the business description when the person has not written one. */
export const BUSINESS =
  'Dunder Mifflin, a paper company in Scranton, Pennsylvania; our customers are local offices and write in English'

type ExampleTest = Readonly<{
  text: string
  /** The earlier lines, one per line as `from: text`. */
  context?: string
  answer: string
}>

type Example = Readonly<{
  id: string
  name: string
  question: string
  kind: Kind
  tests: ReadonlyArray<ExampleTest>
}>

const answer = (label: string, description: string) => ({
  label,
  maybeDescription: Option.some(description),
})

const EXAMPLES: ReadonlyArray<Example> = [
  {
    id: 'example-department',
    name: 'Department',
    question: 'Which department at Dunder Mifflin should handle message?',
    kind: Kind.Choice({
      options: [
        answer(
          'sales',
          'Orders, prices, quotes, paper samples and new customers',
        ),
        answer('accounting', 'Invoices, payments, refunds and credit terms'),
        answer(
          'customer service',
          'Complaints, wrong or damaged deliveries and returns',
        ),
        answer(
          'warehouse',
          'Stock, pickups, delivery times and the loading dock',
        ),
      ],
    }),
    tests: [
      {
        text: 'Hi, what would you charge for 40 boxes of letter size? We are thinking of switching suppliers.',
        answer: 'sales',
      },
      {
        text: 'can someone send me samples of your cardstock before we place an order',
        answer: 'sales',
      },
      {
        text: 'Invoice 4471 lists 20 reams but we only got 15. Could you send a corrected one so I can pay it?',
        answer: 'accounting',
      },
      {
        text: 'We paid last month by bank transfer and still got a late payment notice. Who do I talk to?',
        answer: 'accounting',
      },
      {
        text: 'The whole shipment arrived with water damage, every box is warped. I want this sorted out.',
        answer: 'customer service',
      },
      {
        text: 'I ordered white and you sent ivory. How do I return it?',
        answer: 'customer service',
      },
      {
        text: 'Do you have 200 boxes of legal size in stock right now? If so can we pick them up at the dock tomorrow morning?',
        answer: 'warehouse',
      },
      {
        text: 'What time does your truck get to Wilkes-Barre on Thursdays?',
        answer: 'warehouse',
      },
    ],
  },
  {
    id: 'example-urgency',
    name: 'Urgency',
    question: 'How soon does Dunder Mifflin need to answer message?',
    kind: Kind.Score({
      levels: [
        answer('can wait', 'A general question; next week is fine'),
        answer('this week', 'It matters, but no one is stuck yet'),
        answer(
          'today',
          'A deadline today, a stopped office or a customer about to leave',
        ),
      ],
    }),
    tests: [
      {
        text: 'No rush at all, but do you sell recycled paper? Just curious for next year.',
        answer: 'can wait',
      },
      {
        text: 'When you get a chance, could you send your holiday opening hours?',
        answer: 'can wait',
      },
      {
        text: 'We will need to reorder before the end of the month, can you get me a price by Friday?',
        answer: 'this week',
      },
      {
        text: 'Our last two deliveries were a day late. Not a disaster yet but can we talk about it this week?',
        answer: 'this week',
      },
      {
        text: 'We are completely out of paper and have a county filing to print by 3pm!! Can anyone deliver today??',
        answer: 'today',
      },
      {
        text: 'If this order does not get here today I am cancelling our account and going with Staples.',
        context:
          'Customer: where is our order?\nYou: Let me check with the warehouse.',
        answer: 'today',
      },
    ],
  },
  {
    id: 'example-complaint',
    name: 'Complaint',
    question:
      "Is message a complaint about Dunder Mifflin's paper, service or delivery?",
    kind: Kind.YesNo({
      maybeYes: Option.some(
        'The customer is unhappy with something that went wrong',
      ),
      maybeNo: Option.some(
        'A question, an order, thanks or anything else that is not a complaint',
      ),
    }),
    tests: [
      {
        text: 'This is the third time your driver has left our boxes out in the rain. Unacceptable.',
        answer: 'yes',
      },
      {
        text: 'The last batch keeps jamming our copier and the sheets feel thinner than before, very disappointed',
        answer: 'yes',
      },
      {
        text: 'I have been on hold for 40 minutes and nobody has called me back about my refund.',
        answer: 'yes',
      },
      {
        text: 'Thanks so much for getting that order out so quickly, you saved our week!',
        answer: 'no',
      },
      {
        text: 'Could you add two boxes of envelopes to our regular order?',
        answer: 'no',
      },
      {
        text: 'Yes that works, Tuesday morning is good for us.',
        context:
          'You: Could we deliver on Tuesday morning instead?\nCustomer: Let me check with the office.',
        answer: 'no',
      },
    ],
  },
]

/** The first classifier, for a link that shows how one is written. */
export const FIRST_ID = 'example-department'

export type ExampleSet = Readonly<{
  classifiers: ReadonlyArray<Classifier>
  tests: ReadonlyArray<TestCase>
}>

const toClassifier = (
  example: Example,
  takenHues: ReadonlyArray<number>,
  nowSeconds: number,
): Classifier => ({
  id: example.id,
  name: example.name,
  question: example.question,
  kind: example.kind,
  isEnabled: true,
  showsInChat: true,
  hue: ClassifierColor.pick(example.id, takenHues),
  version: 1,
  updatedAt: nowSeconds,
})

const toTests = (
  example: Example,
  nowSeconds: number,
): ReadonlyArray<TestCase> =>
  Array.map(example.tests, (test, index) =>
    ClassifierTest.make({
      id: `${example.id}-test-${index + 1}`,
      classifierId: example.id,
      text: test.text,
      context: test.context ?? '',
      expected: Target.Label({ label: test.answer }),
      source: 'Typed',
      createdAt: nowSeconds,
    }),
  )

/** The set as it would be stored, its colours picked around the hues already taken. */
export const build = (
  nowSeconds: number,
  takenHues: ReadonlyArray<number> = [],
): ExampleSet => ({
  classifiers: Array.reduce(
    EXAMPLES,
    Array.empty<Classifier>(),
    (classifiers, example) =>
      Array.append(
        classifiers,
        toClassifier(
          example,
          [...takenHues, ...Array.map(classifiers, ({ hue }) => hue)],
          nowSeconds,
        ),
      ),
  ),
  tests: pipe(
    EXAMPLES,
    Array.flatMap(example => toTests(example, nowSeconds)),
  ),
})
