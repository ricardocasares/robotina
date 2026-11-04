import { Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { click, expect, given, role, scene, selector } from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Progress from './progress'

const Message = defineMessageUnion({
  ClickedDownloadMore: {},
})
type Message = typeof Message.Type

const Model = Schema.Struct({ downloadedPercent: Schema.Number })
type Model = typeof Model.Type

const CHUNK_PERCENT = 50

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedDownloadMore: () => ({
      model: modifyFields(model, {
        downloadedPercent: percent => percent + CHUNK_PERCENT,
      }),
    }),
  })

type Options = Readonly<{
  isIndeterminate?: boolean
  hasLabel?: boolean
  className?: string
  indicatorClassName?: string
}>

const view =
  ({ isIndeterminate = false, hasLabel = true, ...options }: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    h.div(
      [],
      [
        Progress.view(
          {
            id: 'download',
            ...(isIndeterminate ? {} : { value: model.downloadedPercent }),
            ...(hasLabel
              ? {
                  label: ['Downloading model'],
                  valueLabel: [`${model.downloadedPercent}%`],
                }
              : { ariaLabel: 'Model download' }),
            ...options,
          },
          h,
        ),
        h.button([h.OnClick(Message.ClickedDownloadMore())], ['Download more']),
      ],
    )

const progress = role('progressbar')
const indicator = selector('[role="progressbar"] div')

describe('Progress', () => {
  test("renders Foldkit's attributes and Mira's bar", () => {
    scene(
      { update, view: view() },
      given({ downloadedPercent: 50 }),
      expect(progress).toHaveAttr('aria-valuenow', '50'),
      expect(progress).toHaveAttr('aria-labelledby', 'download-label'),
      expect(progress).toHaveAttr('data-state', 'loading'),
      expect(selector('#download-label')).toHaveText('Downloading model'),
      expect(progress).toHaveClass('h-1'),
      expect(progress).toHaveClass('rounded-md'),
      expect(progress).toHaveClass('bg-muted'),
      expect(indicator).toHaveClass('bg-primary'),
      expect(indicator).toHaveClass('transition-all'),
      expect(indicator).not.toHaveClass('flex-1'),
    )
  })

  test('the indicator width follows the value until the task completes', () => {
    scene(
      { update, view: view() },
      given({ downloadedPercent: 50 }),
      expect(indicator).toHaveStyle('width', '50%'),
      click(role('button', { name: 'Download more' })),
      expect(indicator).toHaveStyle('width', '100%'),
      expect(progress).toHaveAttr('data-state', 'complete'),
      expect(indicator).toHaveAttr('data-state', 'complete'),
    )
  })

  test('omitting the value renders an indeterminate pulse', () => {
    scene(
      { update, view: view({ isIndeterminate: true }) },
      given({ downloadedPercent: 0 }),
      expect(progress).toHaveAttr('data-state', 'indeterminate'),
      expect(progress).toHaveAttr('data-indeterminate', ''),
      expect(progress).not.toHaveAttr('aria-valuenow'),
      expect(indicator).toHaveAttr('data-indeterminate', ''),
      expect(indicator).not.toHaveStyle('width'),
      expect(indicator).toHaveClass('data-indeterminate:w-1/3'),
      expect(indicator).toHaveClass('data-indeterminate:animate-pulse'),
    )
  })

  test('shows the visible value text beside the label', () => {
    scene(
      { update, view: view() },
      given({ downloadedPercent: 50 }),
      expect(selector('.tabular-nums')).toHaveText('50%'),
    )
  })

  test('without a label the aria-label names the progress bar', () => {
    scene(
      { update, view: view({ hasLabel: false }) },
      given({ downloadedPercent: 50 }),
      expect(role('progressbar', { name: 'Model download' })).toExist(),
      expect(selector('#download-label')).toBeAbsent(),
    )
  })

  test('indicatorClassName colours the bar and the default green gives way to it', () => {
    scene(
      { update, view: view({ indicatorClassName: 'bg-tint' }) },
      given({ downloadedPercent: 50 }),
      expect(indicator).toHaveClass('bg-tint'),
      expect(indicator).not.toHaveClass('bg-primary'),
      expect(indicator).toHaveClass('transition-all'),
      expect(indicator).toHaveStyle('width', '50%'),
    )
  })

  test('indicatorClassName does not touch the track or the wrapper', () => {
    scene(
      { update, view: view({ indicatorClassName: 'bg-tint' }) },
      given({ downloadedPercent: 50 }),
      expect(progress).toHaveClass('bg-muted'),
      expect(progress).not.toHaveClass('bg-tint'),
      expect(selector('.bg-tint')).toExist(),
    )
  })

  test('indicatorClassName follows an indeterminate bar too', () => {
    scene(
      {
        update,
        view: view({ isIndeterminate: true, indicatorClassName: 'bg-tint' }),
      },
      given({ downloadedPercent: 0 }),
      expect(indicator).toHaveClass('bg-tint'),
      expect(indicator).toHaveAttr('data-indeterminate', ''),
      expect(indicator).toHaveClass('data-indeterminate:animate-pulse'),
    )
  })

  test('a bar without indicatorClassName keeps the primary colour', () => {
    scene(
      { update, view: view() },
      given({ downloadedPercent: 50 }),
      expect(indicator).toHaveClass('bg-primary'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'max-w-sm' }) },
      given({ downloadedPercent: 50 }),
      expect(selector('.max-w-sm')).toExist(),
    )
  })
})
