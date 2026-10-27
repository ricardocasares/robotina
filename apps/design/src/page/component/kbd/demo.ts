import { Array, Match, Schema, String, pipe } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, Icon, InputGroup, Kbd } from '@robotina/ui'

// DOMAIN

type Shortcut = Readonly<{ action: string; keys: ReadonlyArray<string> }>

const SHORTCUTS: ReadonlyArray<Shortcut> = [
  { action: 'Search chats', keys: ['⌘', 'K'] },
  { action: 'Start a new chat', keys: ['⌘', 'N'] },
  { action: 'Mute the chat', keys: ['⌘', 'Shift', 'M'] },
  { action: 'Reply with the agent', keys: ['⌘', 'Enter'] },
  { action: 'Close the chat', keys: ['Esc'] },
]

const matchesQuery = (query: string) => (shortcut: Shortcut) =>
  pipe(
    shortcut.action,
    String.toLowerCase,
    String.includes(pipe(query, String.trim, String.toLowerCase)),
  )

// MODEL

export const Model = Schema.Struct({
  query: Schema.String,
})
export type Model = typeof Model.Type

export const init = (): Model => ({ query: '' })

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedQuery: { value: Schema.String },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedQuery: ({ value }) => ({
      model: modifyFields(model, { query: () => value }),
    }),
  })

// VIEW

const ROW_CLASS_NAME = 'flex flex-wrap items-center gap-2'

const keys = (
  labels: ReadonlyArray<string>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Array.map(labels, label => Kbd.view({ children: [label] }, h))

const srOnly = (text: string, h: HtmlBuilder<Message>): Html =>
  h.span([h.Class('sr-only')], [text])

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(ROW_CLASS_NAME)],
    [
      ...keys(['Esc', 'Tab', 'Enter', '⌘', 'Shift'], h),
      Kbd.view({ children: [Icon.chevronUp(''), srOnly('Up arrow', h)] }, h),
      Kbd.view(
        { children: [Icon.chevronDown(''), srOnly('Down arrow', h)] },
        h,
      ),
    ],
  )

const chordsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-start gap-3')],
    [
      Kbd.group({ children: keys(['⌘', 'K'], h) }, h),
      Kbd.group(
        {
          children: [
            Kbd.view({ children: ['Ctrl'] }, h),
            h.span([h.Class('text-xs text-muted-foreground')], ['+']),
            Kbd.view({ children: ['Shift'] }, h),
            h.span([h.Class('text-xs text-muted-foreground')], ['+']),
            Kbd.view({ children: ['M'] }, h),
          ],
        },
        h,
      ),
    ],
  )

const contextsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-start gap-4')],
    [
      Button.view(
        {
          variant: 'outline',
          children: ['Send reply', Kbd.view({ children: ['⌘↵'] }, h)],
        },
        h,
      ),
      h.div(
        [
          h.DataAttribute('slot', 'tooltip-content'),
          h.Class(
            'inline-flex items-center gap-2 rounded-md bg-foreground px-3 py-1.5 text-xs/relaxed text-background',
          ),
        ],
        ['Search chats', Kbd.view({ children: ['⌘K'] }, h)],
      ),
    ],
  )

const shortcutRow = (shortcut: Shortcut, h: HtmlBuilder<Message>): Html =>
  h.keyed('li')(
    shortcut.action,
    [h.Class('flex items-center justify-between gap-4 py-1.5 text-xs/relaxed')],
    [
      h.span([], [shortcut.action]),
      Kbd.group({ children: keys(shortcut.keys, h) }, h),
    ],
  )

const shortcutList = (model: Model, h: HtmlBuilder<Message>): Html =>
  pipe(
    SHORTCUTS,
    Array.filter(matchesQuery(model.query)),
    Array.match({
      onEmpty: () =>
        h.p(
          [h.Class('py-1.5 text-xs/relaxed text-muted-foreground')],
          [`No shortcut matches “${model.query}”.`],
        ),
      onNonEmpty: shortcuts =>
        h.ul(
          [h.Class('divide-y divide-border')],
          Array.map(shortcuts, shortcut => shortcutRow(shortcut, h)),
        ),
    }),
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Keyboard shortcuts'] }, h),
              Card.description(
                { children: ['Search by what you want to do.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-3',
            children: [
              InputGroup.view(
                {
                  id: 'kbd-composed-search',
                  value: model.query,
                  onInput: value => Message.UpdatedQuery({ value }),
                  placeholder: 'Mute, reply, search…',
                  label: ['Find a shortcut'],
                  inlineStart: [Icon.search('')],
                  inlineEnd: [Kbd.view({ children: ['/'] }, h)],
                },
                h,
              ),
              shortcutList(model, h),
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
    [`There is no "${demo}" demo for Kbd.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('chords', () => chordsDemo(h)),
      Match.when('contexts', () => contextsDemo(h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
