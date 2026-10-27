import { Match, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Badge, Card, Input, Kbd, Label, Textarea, cn } from '@whatsabi/ui'

// MODEL

export const Model = Schema.Struct({
  pairingCode: Schema.String,
  backupEmail: Schema.String,
  shortcut: Schema.String,
  replyText: Schema.String,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  pairingCode: '',
  backupEmail: '',
  shortcut: 'thanks',
  replyText: 'Thanks for reaching out! I will get back to you shortly.',
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedPairingCode: { value: Schema.String },
  UpdatedBackupEmail: { value: Schema.String },
  UpdatedShortcut: { value: Schema.String },
  UpdatedReplyText: { value: Schema.String },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedPairingCode: ({ value }) => ({
      model: modifyFields(model, { pairingCode: () => value }),
    }),

    UpdatedBackupEmail: ({ value }) => ({
      model: modifyFields(model, { backupEmail: () => value }),
    }),

    UpdatedShortcut: ({ value }) => ({
      model: modifyFields(model, { shortcut: () => value }),
    }),

    UpdatedReplyText: ({ value }) => ({
      model: modifyFields(model, { replyText: () => value }),
    }),
  })

// VIEW

const DEMO_CLASS_NAME = 'flex w-full max-w-sm flex-col gap-4'

const FIELD_CLASS_NAME = 'flex flex-col gap-2'

const textInput = (
  config: Readonly<{
    id: string
    value: string
    placeholder: string
    onInput: (value: string) => Message
  }>,
  h: HtmlBuilder<Message>,
): Html =>
  h.input([
    h.Id(config.id),
    h.Value(config.value),
    h.OnInput(config.onInput),
    h.Placeholder(config.placeholder),
    h.Class(Input.className()),
  ])

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      h.div(
        [h.Class(FIELD_CLASS_NAME)],
        [
          Label.view(
            {
              attributes: [h.For('label-basic-pairing-code')],
              children: ['Pairing code'],
            },
            h,
          ),
          textInput(
            {
              id: 'label-basic-pairing-code',
              value: model.pairingCode,
              placeholder: 'K7Q2-M9XD',
              onInput: value => Message.UpdatedPairingCode({ value }),
            },
            h,
          ),
        ],
      ),
    ],
  )

const contentDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      h.div(
        [h.Class(FIELD_CLASS_NAME)],
        [
          Label.view(
            {
              attributes: [h.For('label-content-backup-email')],
              children: [
                'Backup email',
                Badge.view({ variant: 'outline', children: ['Optional'] }, h),
              ],
            },
            h,
          ),
          textInput(
            {
              id: 'label-content-backup-email',
              value: model.backupEmail,
              placeholder: 'ada@example.com',
              onInput: value => Message.UpdatedBackupEmail({ value }),
            },
            h,
          ),
        ],
      ),
    ],
  )

const disabledDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(DEMO_CLASS_NAME)],
    [
      h.div(
        [h.Class('group flex flex-col gap-2'), h.DataAttribute('disabled', '')],
        [
          Label.view(
            {
              attributes: [h.For('label-disabled-group')],
              children: ['Dimmed by its group'],
            },
            h,
          ),
          h.input([
            h.Id('label-disabled-group'),
            h.Value('Ricardo’s iPhone'),
            h.Disabled(true),
            h.DataAttribute('disabled', ''),
            h.Class(Input.className()),
          ]),
        ],
      ),
      h.div(
        [h.Class('flex flex-col-reverse gap-2')],
        [
          h.input([
            h.Id('label-disabled-peer'),
            h.Value('Ricardo’s iPhone'),
            h.Disabled(true),
            h.DataAttribute('disabled', ''),
            h.Class(cn('peer', Input.className())),
          ]),
          Label.view(
            {
              attributes: [h.For('label-disabled-peer')],
              children: ['Dimmed by the control before it'],
            },
            h,
          ),
        ],
      ),
    ],
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Quick reply'] }, h),
              Card.description(
                { children: ['Type the shortcut in any chat to send it.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-4',
            children: [
              h.div(
                [h.Class(FIELD_CLASS_NAME)],
                [
                  Label.view(
                    {
                      attributes: [h.For('label-composed-shortcut')],
                      children: ['Shortcut', Kbd.view({ children: ['/'] }, h)],
                    },
                    h,
                  ),
                  textInput(
                    {
                      id: 'label-composed-shortcut',
                      value: model.shortcut,
                      placeholder: 'thanks',
                      onInput: value => Message.UpdatedShortcut({ value }),
                    },
                    h,
                  ),
                ],
              ),
              h.div(
                [h.Class(FIELD_CLASS_NAME)],
                [
                  Label.view(
                    {
                      attributes: [h.For('label-composed-reply')],
                      children: ['Reply'],
                    },
                    h,
                  ),
                  h.textarea([
                    h.Id('label-composed-reply'),
                    h.Value(model.replyText),
                    h.OnInput(value => Message.UpdatedReplyText({ value })),
                    h.Class(Textarea.className()),
                  ]),
                ],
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
    [`There is no "${demo}" demo for Label.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('content', () => contentDemo(model, h)),
      Match.when('disabled', () => disabledDemo(h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
