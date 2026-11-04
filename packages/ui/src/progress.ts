import { Predicate } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Progress as FoldkitProgress } from '@foldkit/ui'

import { cn } from './cn'

/**
 * Progress: the shadcn Mira progress bar over Foldkit's controlled `Progress`
 * helper, for the completion of a task.
 *
 * Renders an optional label and value text above a thin bar. Foldkit supplies
 * `role="progressbar"`, the `aria-value*` attributes, `data-state`
 * (`loading`, `complete`, `indeterminate`) and the indicator's inline width;
 * omit `value` for indeterminate progress, where `data-indeterminate` turns
 * the indicator into a pulsing third of the bar. Without a visible `label`,
 * pass `ariaLabel`.
 *
 *   Progress.view({ id: 'download', value: 42, label: ['Downloading'] }, h)
 *
 * Mira positions its indicator with a transform; Foldkit sets a width, so the
 * indicator drops `flex-1` (a flex basis would override that width).
 */

const FIELD_CLASS_NAME = 'flex w-full flex-col gap-1.5'

const HEADER_CLASS_NAME =
  'flex items-center justify-between gap-2 text-xs/relaxed'

const LABEL_CLASS_NAME = 'font-medium'

const VALUE_LABEL_CLASS_NAME = 'ml-auto text-muted-foreground tabular-nums'

const TRACK_CLASS_NAME =
  'relative flex h-1 w-full items-center overflow-x-hidden rounded-md bg-muted'

const INDICATOR_CLASS_NAME =
  'h-full bg-primary transition-all data-indeterminate:w-1/3 data-indeterminate:animate-pulse'

export type ViewConfig<Message> = Omit<
  FoldkitProgress.ViewConfig<Message>,
  'toView'
> &
  Readonly<{
    label?: ReadonlyArray<Html | string>
    valueLabel?: ReadonlyArray<Html | string>
    className?: string
    indicatorClassName?: string
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    label,
    valueLabel,
    className: extraClassName,
    indicatorClassName,
    ...foldkitConfig
  } = config

  const hasHeader =
    Predicate.isNotUndefined(label) || Predicate.isNotUndefined(valueLabel)

  return FoldkitProgress.view(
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
              [...attributes.progress, h.Class(TRACK_CLASS_NAME)],
              [
                h.div([
                  ...attributes.indicator,
                  h.Class(cn(INDICATOR_CLASS_NAME, indicatorClassName)),
                ]),
              ],
            ),
          ],
        ),
    },
    h,
  )
}
