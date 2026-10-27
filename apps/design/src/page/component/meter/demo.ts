import { Match, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Meter } from '@whatsabi/ui'

// DOMAIN

const CAPACITY_GIGABYTES = 16

const MODEL_GIGABYTES = 2

const LOW_GIGABYTES = 4

const HIGH_GIGABYTES = 12

const OPTIMUM_GIGABYTES = 0

const isStorageFull = (usedGigabytes: number): boolean =>
  Meter.isCritical({
    value: usedGigabytes,
    low: LOW_GIGABYTES,
    high: HIGH_GIGABYTES,
    optimum: OPTIMUM_GIGABYTES,
  })

// MODEL

export const Model = Schema.Struct({ usedGigabytes: Schema.Number })
export type Model = typeof Model.Type

export const init = (): Model => ({ usedGigabytes: 8 })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedAddModel: {},
  ClickedClearCache: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedAddModel: () => ({
      model: modifyFields(model, {
        usedGigabytes: used =>
          Math.min(used + MODEL_GIGABYTES, CAPACITY_GIGABYTES),
      }),
    }),

    ClickedClearCache: () => ({
      model: modifyFields(model, {
        usedGigabytes: used => Math.max(used - MODEL_GIGABYTES, 0),
      }),
    }),
  })

// VIEW

const BAR_CLASS_NAME = 'w-full max-w-sm'

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  Meter.view(
    {
      id: 'meter-basic',
      value: 62,
      label: ['Storage'],
      valueLabel: ['62%'],
      valueText: '62 percent used',
      className: BAR_CLASS_NAME,
    },
    h,
  )

const thresholdsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full max-w-sm flex-col gap-6')],
    [
      Meter.view(
        {
          id: 'meter-storage-ok',
          value: 40,
          low: 20,
          high: 80,
          optimum: 0,
          label: ['Storage used'],
          valueLabel: ['40%'],
        },
        h,
      ),
      Meter.view(
        {
          id: 'meter-storage-full',
          value: 92,
          low: 20,
          high: 80,
          optimum: 0,
          label: ['Storage used'],
          valueLabel: ['92%'],
        },
        h,
      ),
      Meter.view(
        {
          id: 'meter-battery-ok',
          value: 55,
          low: 20,
          high: 80,
          label: ['Phone battery'],
          valueLabel: ['55%'],
        },
        h,
      ),
      Meter.view(
        {
          id: 'meter-battery-low',
          value: 12,
          low: 20,
          high: 80,
          label: ['Phone battery'],
          valueLabel: ['12%'],
        },
        h,
      ),
    ],
  )

const rangeDemo = (h: HtmlBuilder<Message>): Html =>
  Meter.view(
    {
      id: 'meter-context',
      value: 3200,
      min: 0,
      max: 8192,
      label: ['Context window'],
      valueLabel: ['3,200 / 8,192 tokens'],
      valueText: (value, max) => `${value} of ${max} tokens used`,
      className: BAR_CLASS_NAME,
    },
    h,
  )

const storageDemo = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isFull = isStorageFull(model.usedGigabytes)

  return h.div(
    [h.Class('flex w-full max-w-sm flex-col gap-4 text-xs/relaxed')],
    [
      Meter.view(
        {
          id: 'meter-device-storage',
          value: model.usedGigabytes,
          max: CAPACITY_GIGABYTES,
          low: LOW_GIGABYTES,
          high: HIGH_GIGABYTES,
          optimum: OPTIMUM_GIGABYTES,
          label: ['On-device storage'],
          valueLabel: [`${model.usedGigabytes} / ${CAPACITY_GIGABYTES} GB`],
          valueText: (value, max) => `${value} of ${max} gigabytes used`,
        },
        h,
      ),
      h.p(
        [h.Class(isFull ? 'text-destructive' : 'text-muted-foreground')],
        [
          isFull
            ? 'Almost full. Clear the cache before the next download.'
            : 'Room for another model.',
        ],
      ),
      h.div(
        [h.Class('flex items-center gap-2')],
        [
          Button.view(
            {
              onClick: Message.ClickedAddModel(),
              isDisabled: model.usedGigabytes >= CAPACITY_GIGABYTES,
              variant: 'outline',
              size: 'sm',
              children: ['Add a 2 GB model'],
            },
            h,
          ),
          Button.view(
            {
              onClick: Message.ClickedClearCache(),
              isDisabled: model.usedGigabytes <= 0,
              variant: 'ghost',
              size: 'sm',
              children: ['Clear 2 GB of cache'],
            },
            h,
          ),
        ],
      ),
    ],
  )
}

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Meter.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('thresholds', () => thresholdsDemo(h)),
      Match.when('range', () => rangeDemo(h)),
      Match.when('storage', () => storageDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
