import { Predicate } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Switch as FoldkitSwitch } from '@foldkit/ui'

import { cn } from './cn'

/**
 * Switch: the shadcn Mira switch over Foldkit's controlled `Switch` helper.
 *
 * Renders the track and thumb, the label, and an optional description, wired
 * through Foldkit's attribute bundles (`role="switch"`, `aria-checked`, the
 * label and description ids, `data-checked`, `data-disabled`, `data-readonly`).
 * The parent keeps `isChecked` in its Model and handles the `onToggle` Message.
 */

export type Size = 'default' | 'sm'

const FIELD_CLASS_NAME = 'flex items-start gap-2'

const TRACK_CLASS_NAME =
  'group/switch relative inline-flex shrink-0 items-center rounded-full border border-transparent bg-input transition-all outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 data-checked:bg-primary data-disabled:cursor-not-allowed data-readonly:cursor-default dark:bg-input/80 dark:data-checked:bg-primary'

const TRACK_SIZE_CLASS_NAME: Record<Size, string> = {
  default: 'h-[16.6px] w-[28px]',
  sm: 'h-[14px] w-[24px]',
}

const THUMB_CLASS_NAME =
  'pointer-events-none block translate-x-0 rounded-full bg-background ring-0 transition-transform group-data-checked/switch:translate-x-[calc(100%-2px)] dark:bg-foreground dark:group-data-checked/switch:bg-primary-foreground'

const THUMB_SIZE_CLASS_NAME: Record<Size, string> = {
  default: 'size-3.5',
  sm: 'size-3',
}

const LABEL_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none'

const DESCRIPTION_CLASS_NAME =
  'text-left text-xs/relaxed leading-normal font-normal text-muted-foreground'

export type ViewConfig<Message> = Omit<
  FoldkitSwitch.ViewConfig<Message>,
  'toView' | 'hasDescription'
> &
  Readonly<{
    label: ReadonlyArray<Html | string>
    description?: ReadonlyArray<Html | string>
    size?: Size
    className?: string
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    label,
    description,
    size = 'default',
    className: extraClassName,
    ...foldkitConfig
  } = config

  const hasDescription = Predicate.isNotUndefined(description)
  const isDisabled = foldkitConfig.isDisabled === true

  return FoldkitSwitch.view(
    {
      ...foldkitConfig,
      hasDescription,
      toView: attributes =>
        h.div(
          [
            h.Class(
              cn(FIELD_CLASS_NAME, isDisabled && 'opacity-50', extraClassName),
            ),
          ],
          [
            h.button(
              [
                ...attributes.button,
                h.Class(cn(TRACK_CLASS_NAME, TRACK_SIZE_CLASS_NAME[size])),
              ],
              [
                h.span([
                  h.Class(cn(THUMB_CLASS_NAME, THUMB_SIZE_CLASS_NAME[size])),
                ]),
              ],
            ),
            Predicate.isNotUndefined(foldkitConfig.name)
              ? h.input([...attributes.hiddenInput])
              : h.empty,
            h.div(
              [h.Class('grid gap-1')],
              [
                h.label(
                  [...attributes.label, h.Class(LABEL_CLASS_NAME)],
                  label,
                ),
                hasDescription
                  ? h.p(
                      [
                        ...attributes.description,
                        h.Class(DESCRIPTION_CLASS_NAME),
                      ],
                      description,
                    )
                  : h.empty,
              ],
            ),
          ],
        ),
    },
    h,
  )
}
