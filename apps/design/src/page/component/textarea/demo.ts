import { Array, Match, Option, Schema, String, pipe } from 'effect'
import { FieldValidation, Submodel, type Update } from 'foldkit'
import {
  Field,
  NotValidated,
  Rule,
  makeRules,
  validate,
} from 'foldkit/fieldValidation'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, Textarea } from '@whatsabi/ui'

// MODEL

const STATUS_NOTE_LIMIT = 140

export const Model = Schema.Struct({
  awayMessage: Schema.String,
  statusNote: Field(Schema.String),
  replyTemplate: Field(Schema.String),
  instructions: Schema.String,
  maybeSavedInstructions: Schema.Option(Schema.String),
})
export type Model = typeof Model.Type

const statusNoteRules = makeRules({
  rules: [
    Rule.maxLength(
      STATUS_NOTE_LIMIT,
      `Keep it to ${STATUS_NOTE_LIMIT} characters or fewer.`,
    ),
  ],
})

const replyTemplateRules = makeRules({
  required: 'Write the reply you want to send.',
  isEmpty: value => pipe(value, String.trim, String.isEmpty),
})

const validateStatusNote = validate(statusNoteRules)
const validateReplyTemplate = validate(replyTemplateRules)

export const init = (): Model => ({
  awayMessage: '',
  statusNote: NotValidated({ value: '' }),
  replyTemplate: validateReplyTemplate(''),
  instructions:
    'Answer in the language the contact writes in. Keep replies under three sentences. Never share a contact’s number.',
  maybeSavedInstructions: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedAwayMessage: { value: Schema.String },
  UpdatedStatusNote: { value: Schema.String },
  UpdatedReplyTemplate: { value: Schema.String },
  UpdatedInstructions: { value: Schema.String },
  ClickedSaveInstructions: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedAwayMessage: ({ value }) => ({
      model: modifyFields(model, { awayMessage: () => value }),
    }),

    UpdatedStatusNote: ({ value }) => ({
      model: modifyFields(model, {
        statusNote: () => validateStatusNote(value),
      }),
    }),

    UpdatedReplyTemplate: ({ value }) => ({
      model: modifyFields(model, {
        replyTemplate: () => validateReplyTemplate(value),
      }),
    }),

    UpdatedInstructions: ({ value }) => ({
      model: modifyFields(model, { instructions: () => value }),
    }),

    ClickedSaveInstructions: () => ({
      model: modifyFields(model, {
        maybeSavedInstructions: () => Option.some(model.instructions),
      }),
    }),
  })

// VIEW

const DEMO_CLASS_NAME = 'flex w-full max-w-sm flex-col gap-4'

const errorSlot = (field: Field<string>) =>
  FieldValidation.match(field, {
    onNotValidated: () => ({}),
    onValidating: () => ({}),
    onValid: () => ({}),
    onInvalid: ({ errors }) => ({ error: [Array.headNonEmpty(errors)] }),
  })

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Textarea.view(
        {
          id: 'textarea-basic-away-message',
          value: model.awayMessage,
          onInput: value => Message.UpdatedAwayMessage({ value }),
          placeholder: 'Out until Monday. I will reply when I am back.',
          label: ['Away message'],
          description: ['Sent once to anyone who writes while you are away.'],
        },
        h,
      ),
    ],
  )

const growsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Textarea.view(
        {
          id: 'textarea-grows-status-note',
          value: model.statusNote.value,
          onInput: value => Message.UpdatedStatusNote({ value }),
          placeholder: 'Type past the first lines and the field grows.',
          label: ['Status note'],
          description: [
            `${String.length(model.statusNote.value)} of ${STATUS_NOTE_LIMIT} characters`,
          ],
          ...errorSlot(model.statusNote),
        },
        h,
      ),
    ],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      Textarea.view(
        {
          id: 'textarea-states-disabled',
          value: 'Archived with the chat on 12 March.',
          isDisabled: true,
          label: ['Note'],
          description: ['Restore the chat to edit its note.'],
        },
        h,
      ),
      Textarea.view(
        {
          id: 'textarea-states-read-only',
          value: 'You are the Whatsabi agent. Reply on behalf of the owner.',
          isReadOnly: true,
          label: ['Default instructions'],
          description: ['Select to copy. Duplicate the agent to change them.'],
        },
        h,
      ),
      Textarea.view(
        {
          id: 'textarea-states-invalid',
          value: model.replyTemplate.value,
          onInput: value => Message.UpdatedReplyTemplate({ value }),
          label: ['Reply template'],
          ...errorSlot(model.replyTemplate),
        },
        h,
      ),
    ],
  )

const saveStatus = (model: Model): string =>
  Option.match(model.maybeSavedInstructions, {
    onNone: () => 'Not saved yet.',
    onSome: saved =>
      saved === model.instructions ? 'Saved.' : 'You have unsaved changes.',
  })

const isSaved = (model: Model): boolean =>
  Option.exists(
    model.maybeSavedInstructions,
    saved => saved === model.instructions,
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-md',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Agent instructions'] }, h),
              Card.description(
                { children: ['What the agent should know before it replies.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            children: [
              Textarea.view(
                {
                  id: 'textarea-composed-instructions',
                  value: model.instructions,
                  onInput: value => Message.UpdatedInstructions({ value }),
                  label: ['Instructions'],
                  description: [saveStatus(model)],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            children: [
              Button.view(
                {
                  onClick: Message.ClickedSaveInstructions(),
                  isDisabled:
                    String.isEmpty(model.instructions) || isSaved(model),
                  children: ['Save instructions'],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Textarea.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('grows', () => growsDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
