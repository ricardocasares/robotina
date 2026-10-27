import { Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Button, Card, Meter } from '@whatsabi/ui'

// DOMAIN

const MEGABYTES_PER_GIGABYTE = 1024

const STORAGE_CAPACITY_MEGABYTES = 2048

const STORAGE_LOW_MEGABYTES = 512

const STORAGE_HIGH_MEGABYTES = 1800

const MESSAGES_CAPACITY = 500

const MESSAGES_LOW = 100

const MESSAGES_HIGH = 450

const CACHE_CAPACITY_MEGABYTES = 512

const CACHE_LOW_MEGABYTES = 128

const CACHE_HIGH_MEGABYTES = 400

const CACHE_CLEARED_PER_CLICK_MEGABYTES = 150

const OPTIMUM = 0

const formatMegabytes = (megabytes: number): string =>
  megabytes >= MEGABYTES_PER_GIGABYTE
    ? `${(megabytes / MEGABYTES_PER_GIGABYTE).toFixed(1)} GB`
    : `${megabytes} MB`

const isCacheNearlyFull = (cacheMegabytes: number): boolean =>
  Meter.isCritical({
    value: cacheMegabytes,
    low: CACHE_LOW_MEGABYTES,
    high: CACHE_HIGH_MEGABYTES,
    optimum: OPTIMUM,
  })

// MODEL

export const Model = Schema.Struct({
  mediaMegabytes: Schema.Number,
  cacheMegabytes: Schema.Number,
  messagesToday: Schema.Number,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  mediaMegabytes: 1180,
  cacheMegabytes: 460,
  messagesToday: 128,
})

const storageMegabytes = (model: Model): number =>
  model.mediaMegabytes + model.cacheMegabytes

// MESSAGE

export const Message = defineMessageUnion({
  ClickedClearCache: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedClearCache: () => ({
      model: modifyFields(model, {
        cacheMegabytes: cache =>
          Math.max(cache - CACHE_CLEARED_PER_CLICK_MEGABYTES, 0),
      }),
    }),
  })

// VIEW

const storageMeter = (model: Model, h: HtmlBuilder<Message>): Html =>
  Meter.view(
    {
      id: 'usage-storage',
      value: storageMegabytes(model),
      max: STORAGE_CAPACITY_MEGABYTES,
      low: STORAGE_LOW_MEGABYTES,
      high: STORAGE_HIGH_MEGABYTES,
      optimum: OPTIMUM,
      label: ['Storage used'],
      valueLabel: [
        `${formatMegabytes(storageMegabytes(model))} / ${formatMegabytes(STORAGE_CAPACITY_MEGABYTES)}`,
      ],
      valueText: (value, max) =>
        `${formatMegabytes(value)} of ${formatMegabytes(max)} used`,
    },
    h,
  )

const messagesMeter = (model: Model, h: HtmlBuilder<Message>): Html =>
  Meter.view(
    {
      id: 'usage-messages',
      value: model.messagesToday,
      max: MESSAGES_CAPACITY,
      low: MESSAGES_LOW,
      high: MESSAGES_HIGH,
      optimum: OPTIMUM,
      label: ['Messages today'],
      valueLabel: [`${model.messagesToday} / ${MESSAGES_CAPACITY}`],
      valueText: (value, max) => `${value} of ${max} messages sent`,
    },
    h,
  )

const cacheMeter = (model: Model, h: HtmlBuilder<Message>): Html =>
  Meter.view(
    {
      id: 'usage-cache',
      value: model.cacheMegabytes,
      max: CACHE_CAPACITY_MEGABYTES,
      low: CACHE_LOW_MEGABYTES,
      high: CACHE_HIGH_MEGABYTES,
      optimum: OPTIMUM,
      label: ['Model cache'],
      valueLabel: [
        `${formatMegabytes(model.cacheMegabytes)} / ${formatMegabytes(CACHE_CAPACITY_MEGABYTES)}`,
      ],
      valueText: (value, max) =>
        `${formatMegabytes(value)} of ${formatMegabytes(max)} cached`,
    },
    h,
  )

const cacheNote = (model: Model, h: HtmlBuilder<Message>): Html =>
  isCacheNearlyFull(model.cacheMegabytes)
    ? h.span(
        [h.Class('text-destructive'), h.AriaLive('polite')],
        ['The model cache is almost full.'],
      )
    : h.span(
        [h.Class('text-muted-foreground'), h.AriaLive('polite')],
        ['The model cache has room.'],
      )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Usage'] }, h),
              Card.description(
                { children: ['What Whatsabi keeps on this device.'] },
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
              storageMeter(model, h),
              messagesMeter(model, h),
              cacheMeter(model, h),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'justify-between gap-2',
            children: [
              cacheNote(model, h),
              Button.view(
                {
                  variant: 'ghost',
                  size: 'sm',
                  isDisabled: model.cacheMegabytes <= 0,
                  onClick: Message.ClickedClearCache(),
                  children: ['Clear cache'],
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
  ),
)
