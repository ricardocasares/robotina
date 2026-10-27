import { Array, Match, Option, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Card, Icon, Toggle, cn } from '@robotina/ui'

// DOMAIN

const VARIANTS: ReadonlyArray<Toggle.Variant> = ['default', 'outline']

const SIZES: ReadonlyArray<Toggle.Size> = ['sm', 'default', 'lg']

const Filter = Schema.Literals(['unread', 'groups', 'mentions'])
type Filter = typeof Filter.Type

const FILTERS: ReadonlyArray<Filter> = ['unread', 'groups', 'mentions']

const filterLabel = (filter: Filter): string =>
  Match.value(filter).pipe(
    Match.withReturnType<string>(),
    Match.when('unread', () => 'Unread'),
    Match.when('groups', () => 'Groups'),
    Match.when('mentions', () => 'Mentions'),
    Match.exhaustive,
  )

const ThemeChoice = Schema.Literals(['Light', 'Dark', 'System'])
type ThemeChoice = typeof ThemeChoice.Type

const THEME_CHOICES: ReadonlyArray<ThemeChoice> = ['Light', 'Dark', 'System']

const themeIcon = (choice: ThemeChoice): Html =>
  Match.value(choice).pipe(
    Match.withReturnType<Html>(),
    Match.when('Light', () => Icon.sun('')),
    Match.when('Dark', () => Icon.moon('')),
    Match.when('System', () => Icon.monitor('')),
    Match.exhaustive,
  )

const Format = Schema.Literals(['bold', 'italic', 'strikethrough', 'monospace'])
type Format = typeof Format.Type

const FORMATS: ReadonlyArray<Format> = [
  'bold',
  'italic',
  'strikethrough',
  'monospace',
]

const formatLabel = (format: Format): string =>
  Match.value(format).pipe(
    Match.withReturnType<string>(),
    Match.when('bold', () => 'Bold'),
    Match.when('italic', () => 'Italic'),
    Match.when('strikethrough', () => 'Strikethrough'),
    Match.when('monospace', () => 'Monospace'),
    Match.exhaustive,
  )

const formatClassName = (format: Format): string =>
  Match.value(format).pipe(
    Match.withReturnType<string>(),
    Match.when('bold', () => 'font-bold'),
    Match.when('italic', () => 'italic'),
    Match.when('strikethrough', () => 'line-through'),
    Match.when('monospace', () => 'font-mono'),
    Match.exhaustive,
  )

const formatGlyph = (format: Format): string =>
  Match.value(format).pipe(
    Match.withReturnType<string>(),
    Match.when('bold', () => 'B'),
    Match.when('italic', () => 'I'),
    Match.when('strikethrough', () => 'S'),
    Match.when('monospace', () => 'M'),
    Match.exhaustive,
  )

const withMember = <Member>(
  members: ReadonlyArray<Member>,
  member: Member,
  isMember: boolean,
): ReadonlyArray<Member> => {
  if (!isMember) {
    return Array.filter(members, current => current !== member)
  } else if (Array.contains(members, member)) {
    return members
  } else {
    return Array.append(members, member)
  }
}

// MODEL

export const Model = Schema.Struct({
  pressedSamples: Schema.Array(Schema.String),
  maybeFilter: Schema.Option(Filter),
  themeChoice: ThemeChoice,
  composerFormats: Schema.Array(Format),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  pressedSamples: [
    'outline-default',
    'state-pressed',
    'state-disabled-pressed',
  ],
  maybeFilter: Option.some('unread'),
  themeChoice: 'System',
  composerFormats: ['bold'],
})

// MESSAGE

export const Message = defineMessageUnion({
  ToggledSample: { sample: Schema.String, isPressed: Schema.Boolean },
  ToggledFilter: { filter: Filter, isPressed: Schema.Boolean },
  SelectedTheme: { choice: ThemeChoice },
  ToggledComposerFormat: { format: Format, isPressed: Schema.Boolean },
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledSample: ({ sample, isPressed }) => ({
      model: modifyFields(model, {
        pressedSamples: samples => withMember(samples, sample, isPressed),
      }),
    }),
    ToggledFilter: ({ filter, isPressed }) => ({
      model: modifyFields(model, {
        maybeFilter: () => (isPressed ? Option.some(filter) : Option.none()),
      }),
    }),
    SelectedTheme: ({ choice }) => ({
      model: modifyFields(model, { themeChoice: () => choice }),
    }),
    ToggledComposerFormat: ({ format, isPressed }) => ({
      model: modifyFields(model, {
        composerFormats: formats => withMember(formats, format, isPressed),
      }),
    }),
  })

// VIEW

type ToggleOptions = Omit<Toggle.ViewConfig<Message>, 'isPressed' | 'onToggle'>

const sampleToggle = (
  model: Model,
  sample: string,
  options: ToggleOptions,
  h: HtmlBuilder<Message>,
): Html =>
  Toggle.view(
    {
      isPressed: Array.contains(model.pressedSamples, sample),
      onToggle: isPressed => Message.ToggledSample({ sample, isPressed }),
      ...options,
    },
    h,
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  sampleToggle(model, 'mute', { children: ['Mute'] }, h)

const variantRow = (
  model: Model,
  variant: Toggle.Variant,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('div')(
    variant,
    [h.Class('flex items-center gap-3')],
    [
      h.span(
        [h.Class('w-14 text-xs/relaxed text-muted-foreground')],
        [variant],
      ),
      ...Array.map(SIZES, size =>
        sampleToggle(
          model,
          `${variant}-${size}`,
          { variant, size, children: ['Mute'] },
          h,
        ),
      ),
    ],
  )

const variantsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid gap-3')],
    [
      h.div(
        [h.Class('flex items-center gap-3')],
        [
          h.span([h.Class('w-14')]),
          ...Array.map(SIZES, size =>
            h.span(
              [h.Class('w-12 text-xs/relaxed text-muted-foreground')],
              [size],
            ),
          ),
        ],
      ),
      ...Array.map(VARIANTS, variant => variantRow(model, variant, h)),
    ],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center justify-center gap-2')],
    [
      sampleToggle(
        model,
        'state-pressed',
        { variant: 'outline', children: ['Pressed'] },
        h,
      ),
      sampleToggle(
        model,
        'state-disabled',
        { variant: 'outline', isDisabled: true, children: ['Disabled'] },
        h,
      ),
      sampleToggle(
        model,
        'state-disabled-pressed',
        {
          variant: 'outline',
          isDisabled: true,
          children: ['Disabled and pressed'],
        },
        h,
      ),
    ],
  )

const filterToggle = (
  model: Model,
  filter: Filter,
  h: HtmlBuilder<Message>,
): Html =>
  Toggle.view(
    {
      isPressed: Option.contains(model.maybeFilter, filter),
      onToggle: isPressed => Message.ToggledFilter({ filter, isPressed }),
      variant: 'outline',
      children: [filterLabel(filter)],
    },
    h,
  )

const themeToggle = (
  model: Model,
  choice: ThemeChoice,
  h: HtmlBuilder<Message>,
): Html =>
  Toggle.view(
    {
      isPressed: model.themeChoice === choice,
      onToggle: () => Message.SelectedTheme({ choice }),
      variant: 'outline',
      children: [themeIcon(choice)],
      attributes: [h.AriaLabel(choice)],
    },
    h,
  )

const groupsDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid justify-items-center gap-6')],
    [
      Toggle.group(
        {
          ariaLabel: 'Chat filter',
          variant: 'outline',
          children: Array.map(FILTERS, filter =>
            filterToggle(model, filter, h),
          ),
        },
        h,
      ),
      Toggle.group(
        {
          ariaLabel: 'Theme',
          variant: 'outline',
          spacing: 0,
          children: Array.map(THEME_CHOICES, choice =>
            themeToggle(model, choice, h),
          ),
        },
        h,
      ),
    ],
  )

const formatToggle = (
  model: Model,
  format: Format,
  h: HtmlBuilder<Message>,
): Html =>
  Toggle.view(
    {
      isPressed: Array.contains(model.composerFormats, format),
      onToggle: isPressed =>
        Message.ToggledComposerFormat({ format, isPressed }),
      variant: 'outline',
      size: 'sm',
      children: [
        h.span([h.Class(formatClassName(format))], [formatGlyph(format)]),
      ],
      attributes: [h.AriaLabel(formatLabel(format))],
    },
    h,
  )

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Reply to Ana'] }, h),
              Card.description(
                { children: ['Format the reply the agent drafted.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'grid gap-3',
            children: [
              Toggle.group(
                {
                  ariaLabel: 'Text formatting',
                  variant: 'outline',
                  size: 'sm',
                  spacing: 0,
                  children: Array.map(FORMATS, format =>
                    formatToggle(model, format, h),
                  ),
                },
                h,
              ),
              h.p(
                [
                  h.Class(
                    cn(
                      'rounded-md bg-muted px-3 py-2',
                      Array.map(model.composerFormats, formatClassName),
                    ),
                  ),
                ],
                ['Running late, see you at 7.'],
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
    [`There is no "${demo}" demo for Toggle.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('variants', () => variantsDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('groups', () => groupsDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
