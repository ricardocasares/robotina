import { Predicate } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Meter as FoldkitMeter } from '@foldkit/ui'

import { cn } from './cn'

/**
 * Meter: a measurement within a known range (storage used, battery left),
 * drawn as Mira's progress bar over Foldkit's controlled `Meter` helper.
 *
 * Foldkit supplies `role="meter"`, the `aria-value*` attributes, the
 * `data-value|min|max|low|high|optimum` hooks and the fill's inline width.
 * `low`, `high` and `optimum` never change the ARIA attributes; this module
 * uses them to decide when the fill turns `bg-destructive`, through
 * `data-critical` on the fill (see `isCritical`):
 *
 * - the thresholds split the range into a low, a medium and a high region;
 * - `optimum` names the region that is good, and the fill is critical when
 *   the value sits in the region farthest from it;
 * - without `optimum`, higher is better, so below `low` is critical.
 *
 * A storage meter that fills up sets `optimum` near zero, so a value above
 * `high` is critical. Use `Progress` for the completion of a task.
 *
 *   Meter.view({ id: 'storage', value: 92, low: 20, high: 80, optimum: 0, label: ['Storage'] }, h)
 */

export type Region = 'low' | 'medium' | 'high'

const FIELD_CLASS_NAME = 'flex w-full flex-col gap-1.5'

const HEADER_CLASS_NAME =
  'flex items-center justify-between gap-2 text-xs/relaxed'

const LABEL_CLASS_NAME = 'font-medium'

const VALUE_LABEL_CLASS_NAME = 'ml-auto text-muted-foreground tabular-nums'

const TRACK_CLASS_NAME =
  'relative flex h-1 w-full items-center overflow-x-hidden rounded-md bg-muted'

const FILL_CLASS_NAME =
  'h-full bg-primary transition-all data-critical:bg-destructive'

const REGION_RANK: Record<Region, number> = { low: 0, medium: 1, high: 2 }

const FARTHEST_REGION_DISTANCE = 2

export type Thresholds = Readonly<{
  low?: number | undefined
  high?: number | undefined
}>

export type CriticalityInput = Thresholds &
  Readonly<{
    value: number
    optimum?: number | undefined
  }>

export const regionOf = (value: number, thresholds: Thresholds): Region => {
  if (Predicate.isNotUndefined(thresholds.low) && value < thresholds.low) {
    return 'low'
  } else if (
    Predicate.isNotUndefined(thresholds.high) &&
    value > thresholds.high
  ) {
    return 'high'
  } else {
    return 'medium'
  }
}

export const isCritical = (input: CriticalityInput): boolean => {
  const optimumRegion = Predicate.isUndefined(input.optimum)
    ? 'high'
    : regionOf(input.optimum, input)

  return (
    Math.abs(
      REGION_RANK[regionOf(input.value, input)] - REGION_RANK[optimumRegion],
    ) === FARTHEST_REGION_DISTANCE
  )
}

export type ViewConfig<Message> = Omit<
  FoldkitMeter.ViewConfig<Message>,
  'toView'
> &
  Readonly<{
    label?: ReadonlyArray<Html | string>
    valueLabel?: ReadonlyArray<Html | string>
    className?: string
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    label,
    valueLabel,
    className: extraClassName,
    ...foldkitConfig
  } = config

  const hasHeader =
    Predicate.isNotUndefined(label) || Predicate.isNotUndefined(valueLabel)

  return FoldkitMeter.view(
    {
      ...foldkitConfig,
      toView: attributes =>
        h.div(
          [h.Class(cn(FIELD_CLASS_NAME, extraClassName))],
          [
            hasHeader
              ? h.div(
                  [h.Class(HEADER_CLASS_NAME)],
                  [
                    Predicate.isUndefined(label)
                      ? h.empty
                      : h.span(
                          [...attributes.label, h.Class(LABEL_CLASS_NAME)],
                          label,
                        ),
                    Predicate.isUndefined(valueLabel)
                      ? h.empty
                      : h.span([h.Class(VALUE_LABEL_CLASS_NAME)], valueLabel),
                  ],
                )
              : h.empty,
            h.div(
              [...attributes.meter, h.Class(TRACK_CLASS_NAME)],
              [
                h.div([
                  ...attributes.fill,
                  ...(isCritical(foldkitConfig)
                    ? [h.DataAttribute('critical', '')]
                    : []),
                  h.Class(FILL_CLASS_NAME),
                ]),
              ],
            ),
          ],
        ),
    },
    h,
  )
}
