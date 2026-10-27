import { Array, Match, Option, Schema, pipe } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Disclosure } from '@whatsabi/ui'

// MODEL

const Question = Schema.Literals(['linkDevice', 'readChats', 'agentMemory'])
type Question = typeof Question.Type

const QUESTIONS: ReadonlyArray<Question> = [
  'linkDevice',
  'readChats',
  'agentMemory',
]

export const Model = Schema.Struct({
  isDetailsOpen: Schema.Boolean,
  isPinnedOpen: Schema.Boolean,
  isArchivedOpen: Schema.Boolean,
  maybeOpenQuestion: Schema.Option(Question),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  isDetailsOpen: false,
  isPinnedOpen: true,
  isArchivedOpen: false,
  maybeOpenQuestion: Option.some('linkDevice'),
})

// MESSAGE

export const Message = defineMessageUnion({
  ToggledDetails: { isOpen: Schema.Boolean },
  ToggledPinned: { isOpen: Schema.Boolean },
  ToggledArchived: { isOpen: Schema.Boolean },
  ToggledQuestion: { question: Question, isOpen: Schema.Boolean },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledDetails: ({ isOpen }) => ({
      model: modifyFields(model, { isDetailsOpen: () => isOpen }),
    }),

    ToggledPinned: ({ isOpen }) => ({
      model: modifyFields(model, { isPinnedOpen: () => isOpen }),
    }),

    ToggledArchived: ({ isOpen }) => ({
      model: modifyFields(model, { isArchivedOpen: () => isOpen }),
    }),

    ToggledQuestion: ({ question, isOpen }) => ({
      model: modifyFields(model, {
        maybeOpenQuestion: () =>
          isOpen ? Option.some(question) : Option.none(),
      }),
    }),
  })

// VIEW

const questionLabel = (question: Question): string =>
  Match.value(question).pipe(
    Match.withReturnType<string>(),
    Match.when('linkDevice', () => 'How do I link another device?'),
    Match.when('readChats', () => 'Can the agent read my chats?'),
    Match.when('agentMemory', () => 'Does the agent remember me?'),
    Match.exhaustive,
  )

const questionAnswer = (question: Question): string =>
  Match.value(question).pipe(
    Match.withReturnType<string>(),
    Match.when(
      'linkDevice',
      () =>
        'Open Linked devices on your phone, choose Link a device and scan the code shown on the new one.',
    ),
    Match.when(
      'readChats',
      () =>
        'Only the chats you share with it. Everything else stays on your devices.',
    ),
    Match.when(
      'agentMemory',
      () =>
        'It keeps short notes about your preferences, and you can clear them whenever you like.',
    ),
    Match.exhaustive,
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('w-72')],
    [
      Disclosure.view(
        {
          id: 'disclosure-demo-details',
          isOpen: model.isDetailsOpen,
          onToggle: isOpen => Message.ToggledDetails({ isOpen }),
          label: ['Linked devices'],
          children: [
            h.p(
              [],
              ['Your phone and this laptop. Unlink either one at any time.'],
            ),
          ],
        },
        h,
      ),
    ],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-72 flex-col gap-2')],
    [
      Disclosure.view(
        {
          id: 'disclosure-demo-pinned',
          isOpen: model.isPinnedOpen,
          onToggle: isOpen => Message.ToggledPinned({ isOpen }),
          label: ['Pinned chats (open)'],
          children: [h.p([], ['Ana Souza, Design team and Mom.'])],
        },
        h,
      ),
      Disclosure.view(
        {
          id: 'disclosure-demo-archived',
          isOpen: model.isArchivedOpen,
          onToggle: isOpen => Message.ToggledArchived({ isOpen }),
          isDisabled: true,
          label: ['Archived chats (disabled)'],
          children: [h.p([], ['Nothing is archived yet.'])],
        },
        h,
      ),
    ],
  )

const accordionDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Disclosure.accordion(
    {
      className: 'w-96 max-w-full',
      children: pipe(
        QUESTIONS,
        Array.map(question =>
          Disclosure.view(
            {
              id: `disclosure-demo-${question}`,
              isOpen: Option.contains(model.maybeOpenQuestion, question),
              onToggle: isOpen => Message.ToggledQuestion({ question, isOpen }),
              label: [questionLabel(question)],
              children: [h.p([], [questionAnswer(question)])],
            },
            h,
          ),
        ),
      ),
    },
    h,
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Disclosure.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.withReturnType<Html>(),
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('accordion', () => accordionDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
