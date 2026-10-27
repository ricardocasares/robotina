import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { click, expect, given, role, scene, selector } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, expect as expectValue, test } from 'vitest'

import * as Meter from './meter'

const Message = defineMessageUnion({
  ClickedAddFiles: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ usedPercent: Schema.Number })
type Model = typeof Model.Type

const FILES_PERCENT = 10

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedAddFiles: () => ({
      model: modifyFields(model, {
        usedPercent: percent => percent + FILES_PERCENT,
      }),
    }),
  })

type Options = Readonly<{
  hasLabel?: boolean
  optimum?: number
  className?: string
}>

const view =
  ({ hasLabel = true, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        Meter.view(
          {
            id: 'storage',
            value: model.usedPercent,
            low: 20,
            high: 80,
            ...(hasLabel
              ? {
                  label: ['Storage'],
                  valueLabel: [`${model.usedPercent}% used`],
                }
              : { ariaLabel: 'Storage used' }),
            ...options,
          },
          h,
        ),
        h.button([h.OnClick(Message.ClickedAddFiles())], ['Add files']),
      ],
    )

const meter = role('meter')
const fill = selector('[role="meter"] div')

describe('Meter', () => {
  test("renders Foldkit's attributes and Mira's bar", () => {
    scene(
      { update, view: view() },
      given({ usedPercent: 40 }),
      expect(meter).toHaveAttr('aria-valuenow', '40'),
      expect(meter).toHaveAttr('aria-labelledby', 'storage-label'),
      expect(selector('#storage-label')).toHaveText('Storage'),
      expect(meter).toHaveClass('h-1'),
      expect(meter).toHaveClass('rounded-md'),
      expect(meter).toHaveClass('bg-muted'),
      expect(meter).toHaveClass('overflow-x-hidden'),
      expect(fill).toHaveClass('bg-primary'),
      expect(fill).toHaveClass('transition-all'),
      expect(fill).not.toHaveClass('flex-1'),
    )
  })

  test('the fill width follows the value', () => {
    scene(
      { update, view: view() },
      given({ usedPercent: 40 }),
      expect(fill).toHaveStyle('width', '40%'),
      click(role('button', { name: 'Add files' })),
      expect(fill).toHaveStyle('width', '50%'),
      expect(meter).toHaveAttr('aria-valuenow', '50'),
    )
  })

  test('shows the visible value text beside the label', () => {
    scene(
      { update, view: view() },
      given({ usedPercent: 40 }),
      expect(selector('.tabular-nums')).toHaveText('40% used'),
    )
  })

  test('without a label the aria-label names the meter', () => {
    scene(
      { update, view: view({ hasLabel: false }) },
      given({ usedPercent: 40 }),
      expect(role('meter', { name: 'Storage used' })).toExist(),
      expect(selector('#storage-label')).toBeAbsent(),
    )
  })

  test('exposes the thresholds as data attributes', () => {
    scene(
      { update, view: view({ optimum: 0 }) },
      given({ usedPercent: 40 }),
      expect(meter).toHaveAttr('data-low', '20'),
      expect(meter).toHaveAttr('data-high', '80'),
      expect(meter).toHaveAttr('data-optimum', '0'),
    )
  })

  test('the fill turns critical when the value reaches the far region', () => {
    scene(
      { update, view: view({ optimum: 0 }) },
      given({ usedPercent: 70 }),
      expect(fill).not.toHaveAttr('data-critical'),
      click(role('button', { name: 'Add files' })),
      expect(fill).not.toHaveAttr('data-critical'),
      click(role('button', { name: 'Add files' })),
      expect(fill).toHaveAttr('data-critical', ''),
      expect(fill).toHaveClass('data-critical:bg-destructive'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'max-w-sm' }) },
      given({ usedPercent: 40 }),
      expect(selector('.max-w-sm')).toExist(),
    )
  })
})

describe('Meter.isCritical', () => {
  const thresholds = { low: 20, high: 80 }

  test('without an optimum, only a value below low is critical', () => {
    expectValue(Meter.isCritical({ ...thresholds, value: 10 })).toBe(true)
    expectValue(Meter.isCritical({ ...thresholds, value: 50 })).toBe(false)
    expectValue(Meter.isCritical({ ...thresholds, value: 95 })).toBe(false)
  })

  test('an optimum in the low region makes a value above high critical', () => {
    const input = { ...thresholds, optimum: 0 }

    expectValue(Meter.isCritical({ ...input, value: 5 })).toBe(false)
    expectValue(Meter.isCritical({ ...input, value: 50 })).toBe(false)
    expectValue(Meter.isCritical({ ...input, value: 95 })).toBe(true)
  })

  test('an optimum in the high region makes a value below low critical', () => {
    const input = { ...thresholds, optimum: 100 }

    expectValue(Meter.isCritical({ ...input, value: 5 })).toBe(true)
    expectValue(Meter.isCritical({ ...input, value: 95 })).toBe(false)
  })

  test('an optimum in the medium region is never critical', () => {
    const input = { ...thresholds, optimum: 50 }

    expectValue(Meter.isCritical({ ...input, value: 5 })).toBe(false)
    expectValue(Meter.isCritical({ ...input, value: 95 })).toBe(false)
  })

  test('without thresholds nothing is critical', () => {
    expectValue(Meter.isCritical({ value: 0 })).toBe(false)
    expectValue(Meter.isCritical({ value: 100, optimum: 0 })).toBe(false)
  })
})
