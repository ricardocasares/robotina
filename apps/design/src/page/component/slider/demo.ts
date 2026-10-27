import { Array, Match, Option, Schema } from 'effect'
import { Submodel, Subscription, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Card, Slider } from '@robotina/ui'

// DOMAIN

type AutonomyLevel = Readonly<{ name: string; outcome: string }>

const AUTONOMY_LEVELS: ReadonlyArray<AutonomyLevel> = [
  { name: 'Observe', outcome: 'Reads your chats and never writes.' },
  { name: 'Suggest', outcome: 'Shows ideas in the app. Nothing is drafted.' },
  { name: 'Draft', outcome: 'Writes replies and leaves them for you.' },
  { name: 'Ask first', outcome: 'Proposes replies and waits for a yes.' },
  { name: 'Autopilot', outcome: 'Replies on its own and tells you after.' },
]

const levelAt = (value: number): Option.Option<AutonomyLevel> =>
  Array.get(AUTONOMY_LEVELS, value)

const levelName = (value: number): string =>
  Option.match(levelAt(value), {
    onNone: () => String(value),
    onSome: ({ name }) => name,
  })

const percent = (value: number): string => `${value}%`

// MODEL

const Entry = Schema.Struct({ slider: Slider.Model, value: Schema.Number })
type Entry = typeof Entry.Type

export const Model = Schema.Struct({ entries: Schema.Array(Entry) })
export type Model = typeof Model.Type

type SliderRange = Readonly<{ min: number; max: number; step: number }>

const makeEntry = (id: string, range: SliderRange, value: number): Entry => ({
  slider: Slider.init({ id, ...range }),
  value: Slider.snapAndClamp(value, range.min, range.max, range.step),
})

const PERCENT_RANGE: SliderRange = { min: 0, max: 100, step: 1 }

const AUTONOMY_RANGE: SliderRange = {
  min: 0,
  max: AUTONOMY_LEVELS.length - 1,
  step: 1,
}

const DRAGGABLE_SLIDER_IDS: ReadonlyArray<string> = [
  'slider-volume',
  'slider-speaker',
  'slider-microphone',
  'slider-autonomy',
]

export const init = (): Model => ({
  entries: [
    makeEntry('slider-volume', PERCENT_RANGE, 50),
    makeEntry('slider-speaker', PERCENT_RANGE, 70),
    makeEntry('slider-microphone', PERCENT_RANGE, 40),
    makeEntry('slider-disabled', PERCENT_RANGE, 30),
    makeEntry('slider-read-only', PERCENT_RANGE, 80),
    makeEntry('slider-autonomy', AUTONOMY_RANGE, 3),
  ],
})

// MESSAGE

export const Message = defineMessageUnion({
  GotSliderMessage: { sliderId: Schema.String, message: Slider.Message },
})
export type Message = typeof Message.Type

// UPDATE

const findEntry = (model: Model, sliderId: string): Option.Option<Entry> =>
  Array.findFirst(model.entries, entry => entry.slider.id === sliderId)

const modifyEntry = (
  model: Model,
  sliderId: string,
  change: (entry: Entry) => Entry,
): Model =>
  modifyFields(model, {
    entries: Array.map(entry =>
      entry.slider.id === sliderId ? change(entry) : entry,
    ),
  })

const foldSlider = (sliderId: string) =>
  Update.foldChild({
    update: Slider.update,
    read: (model: Model) =>
      Option.map(findEntry(model, sliderId), entry => entry.slider),
    write: (model, nextSlider) =>
      modifyEntry(model, sliderId, entry =>
        modifyFields(entry, { slider: () => nextSlider }),
      ),
    toParentMessage: message => Message.GotSliderMessage({ sliderId, message }),
    foldOutMessage: Slider.OutMessage.match<Update.Step<Model, Message>>({
      ChangedValue:
        ({ value }) =>
        model => ({
          model: modifyEntry(model, sliderId, entry =>
            modifyFields(entry, { value: () => value }),
          ),
        }),
    }),
  })

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotSliderMessage: ({ sliderId, message }) =>
      foldSlider(sliderId)(model, message),
  })

// SUBSCRIPTIONS

export const subscriptions = Subscription.aggregate<Model, Message>()(
  ...Array.map(DRAGGABLE_SLIDER_IDS, sliderId =>
    Subscription.lift({
      [`${sliderId}-pointer`]: Slider.subscriptions.dragPointer,
      [`${sliderId}-escape`]: Slider.subscriptions.dragEscape,
    })<Model, Message>({
      read: model =>
        Option.map(findEntry(model, sliderId), entry => entry.slider),
      toParentMessage: message =>
        Message.GotSliderMessage({ sliderId, message }),
    }),
  ),
)

// VIEW

type SliderInputs = Omit<Slider.ViewInputs, 'value'>

const sliderView = (
  model: Model,
  sliderId: string,
  toInputs: (value: number) => SliderInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(findEntry(model, sliderId), {
    onNone: () => h.empty,
    onSome: ({ slider, value }) =>
      h.submodel({
        slotId: sliderId,
        model: slider,
        view: Slider.view,
        viewInputs: { value, ...toInputs(value) },
        toParentMessage: message =>
          Message.GotSliderMessage({ sliderId, message }),
      }),
  })

const percentInputs =
  (label: string) =>
  (value: number): SliderInputs => ({
    label: [label],
    valueLabel: [percent(value)],
    formatValue: percent,
  })

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('w-full max-w-sm')],
    [
      sliderView(
        model,
        'slider-volume',
        percentInputs('Voice message volume'),
        h,
      ),
    ],
  )

const verticalDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('h-48')],
    [
      sliderView(
        model,
        'slider-speaker',
        value => ({
          orientation: 'Vertical',
          ariaLabel: 'Speaker volume',
          valueLabel: [percent(value)],
          formatValue: percent,
        }),
        h,
      ),
    ],
  )

const isDragging = (model: Model, sliderId: string): boolean =>
  Option.match(findEntry(model, sliderId), {
    onNone: () => false,
    onSome: ({ slider }) =>
      Match.value(slider.dragState).pipe(
        Match.tag('Dragging', () => true),
        Match.orElse(() => false),
      ),
  })

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid w-full max-w-sm gap-6')],
    [
      h.div(
        [h.Class('grid gap-2')],
        [
          sliderView(
            model,
            'slider-microphone',
            percentInputs('Microphone gain'),
            h,
          ),
          h.p(
            [h.Class('text-xs/relaxed text-muted-foreground')],
            [
              isDragging(model, 'slider-microphone')
                ? 'Dragging: the ring stays on the thumb until you let go.'
                : 'Hold the thumb to see the dragging state.',
            ],
          ),
        ],
      ),
      sliderView(
        model,
        'slider-disabled',
        value => ({ ...percentInputs('Disabled')(value), isDisabled: true }),
        h,
      ),
      sliderView(
        model,
        'slider-read-only',
        value => ({ ...percentInputs('Read-only')(value), isReadOnly: true }),
        h,
      ),
    ],
  )

const autonomyOutcome = (model: Model): string =>
  Option.match(findEntry(model, 'slider-autonomy'), {
    onNone: () => '',
    onSome: ({ value }) =>
      Option.match(levelAt(value), {
        onNone: () => '',
        onSome: ({ outcome }) => outcome,
      }),
  })

const composedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-full max-w-sm',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Agent autonomy'] }, h),
              Card.description(
                { children: ['How far the agent goes before it asks you.'] },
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
              sliderView(
                model,
                'slider-autonomy',
                value => ({
                  label: ['Autonomy'],
                  valueLabel: [levelName(value)],
                  formatValue: levelName,
                }),
                h,
              ),
              h.p(
                [h.Class('text-xs/relaxed text-muted-foreground')],
                [autonomyOutcome(model)],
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
    [`There is no "${demo}" demo for Slider.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('vertical', () => verticalDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('composed', () => composedDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
