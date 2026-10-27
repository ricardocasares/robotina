import { Predicate } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Fieldset as FoldkitFieldset } from '@foldkit/ui'

import { cn } from './cn'

/**
 * Fieldset: the shadcn Mira field set over Foldkit's `Fieldset` helper.
 *
 * Renders a native `<fieldset>` with a `<legend>`, an optional description and
 * the controls in `children`, wired through Foldkit's bundle (`id`,
 * `aria-describedby`, the native `disabled`, `data-disabled`). A disabled
 * fieldset disables every control inside it, and the `data-disabled` hook dims
 * the whole group (`opacity-50`). `variant` picks the legend: `legend` is a
 * heading for the group (`text-sm`), `label` a caption (`text-xs/relaxed`).
 * `group` is the vertical stack of fields that goes inside.
 *
 *   Fieldset.view(
 *     {
 *       id: 'notifications',
 *       legend: ['Notifications'],
 *       description: ['Choose what pings your phone.'],
 *       children: [Fieldset.group({ children: fields }, h)],
 *     },
 *     h,
 *   )
 */

export type Variant = 'legend' | 'label'

const FIELDSET_CLASS_NAME =
  'flex min-w-0 flex-col gap-4 data-disabled:opacity-50'

const LEGEND_CLASS_NAME = 'mb-2 font-medium'

const LEGEND_VARIANT_CLASS_NAME: Record<Variant, string> = {
  legend: 'text-sm',
  label: 'text-xs/relaxed',
}

const DESCRIPTION_CLASS_NAME =
  '-mt-1.5 text-left text-xs/relaxed leading-normal font-normal text-muted-foreground [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary'

const GROUP_CLASS_NAME =
  'group/field-group @container/field-group flex w-full flex-col gap-4'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(FIELDSET_CLASS_NAME, options.className)

export const legendId = FoldkitFieldset.legendId

export const descriptionId = FoldkitFieldset.descriptionId

export type ViewConfig<Message> = Omit<
  FoldkitFieldset.ViewConfig<Message>,
  'toView' | 'hasDescription'
> &
  Readonly<{
    legend: ReadonlyArray<Html | string>
    description?: ReadonlyArray<Html | string>
    children: ReadonlyArray<Html | string>
    variant?: Variant
    className?: string
    legendClassName?: string
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    legend,
    description,
    children,
    variant = 'legend',
    className: extraClassName,
    legendClassName,
    ...foldkitConfig
  } = config

  const hasDescription = Predicate.isNotUndefined(description)

  return FoldkitFieldset.view(
    {
      ...foldkitConfig,
      hasDescription,
      toView: attributes =>
        h.fieldset(
          [
            ...attributes.fieldset,
            h.Class(className({ className: extraClassName })),
          ],
          [
            h.legend(
              [
                ...attributes.legend,
                h.Class(
                  cn(
                    LEGEND_CLASS_NAME,
                    LEGEND_VARIANT_CLASS_NAME[variant],
                    legendClassName,
                  ),
                ),
              ],
              legend,
            ),
            hasDescription
              ? h.p(
                  [...attributes.description, h.Class(DESCRIPTION_CLASS_NAME)],
                  description,
                )
              : h.empty,
            ...children,
          ],
        ),
    },
    h,
  )
}

export type GroupConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export const group = <Message>(
  config: GroupConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div([h.Class(cn(GROUP_CLASS_NAME, config.className))], config.children)
