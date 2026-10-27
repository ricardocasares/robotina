import { Predicate } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Checkbox as FoldkitCheckbox } from '@foldkit/ui'

import { cn } from './cn'
import * as Icon from './icon'

/**
 * Checkbox: the shadcn Mira checkbox over Foldkit's controlled `Checkbox` helper.
 *
 * Renders the box, the label and an optional description, wired through
 * Foldkit's attribute bundles (`role="checkbox"`, `aria-checked` including
 * `"mixed"`, the label and description ids, `data-checked`, `data-indeterminate`,
 * `data-disabled`, `data-readonly`). The box shows a check when checked and a
 * minus when indeterminate. The parent keeps `isChecked` in its Model and
 * handles the `onToggle` Message; a hidden input is rendered only when `name`
 * is given.
 *
 *   Checkbox.view(
 *     {
 *       id: 'terms',
 *       isChecked: model.hasAcceptedTerms,
 *       onToggle: isChecked => ToggledTerms({ isChecked }),
 *       label: ['Accept the terms'],
 *     },
 *     h,
 *   )
 */

const FIELD_CLASS_NAME = 'flex gap-2'

const FIELD_WITH_DESCRIPTION_CLASS_NAME =
  'items-start [&>[role=checkbox]]:mt-px'

const FIELD_WITHOUT_DESCRIPTION_CLASS_NAME = 'items-center'

const BOX_CLASS_NAME =
  'relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input transition-shadow outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 data-disabled:cursor-not-allowed data-readonly:cursor-default dark:bg-input/30 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground dark:data-checked:bg-primary dark:data-indeterminate:bg-primary [&>svg]:size-3.5'

const LABEL_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none'

const DESCRIPTION_CLASS_NAME =
  'text-left text-xs/relaxed leading-normal font-normal text-muted-foreground'

export type ViewConfig<Message> = Omit<
  FoldkitCheckbox.ViewConfig<Message>,
  'toView' | 'hasDescription'
> &
  Readonly<{
    label: ReadonlyArray<Html | string>
    description?: ReadonlyArray<Html | string>
    className?: string
  }>

const indicator = (
  isChecked: boolean,
  isIndeterminate: boolean,
): ReadonlyArray<Html> => {
  if (isIndeterminate) {
    return [Icon.minus('')]
  } else if (isChecked) {
    return [Icon.check('')]
  } else {
    return []
  }
}

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    label,
    description,
    className: extraClassName,
    ...foldkitConfig
  } = config

  const hasDescription = Predicate.isNotUndefined(description)
  const isDisabled = foldkitConfig.isDisabled === true
  const isIndeterminate = foldkitConfig.isIndeterminate === true

  return FoldkitCheckbox.view(
    {
      ...foldkitConfig,
      hasDescription,
      toView: attributes =>
        h.div(
          [
            h.Class(
              cn(
                FIELD_CLASS_NAME,
                hasDescription
                  ? FIELD_WITH_DESCRIPTION_CLASS_NAME
                  : FIELD_WITHOUT_DESCRIPTION_CLASS_NAME,
                isDisabled && 'opacity-50',
                extraClassName,
              ),
            ),
          ],
          [
            h.button(
              [...attributes.checkbox, h.Class(BOX_CLASS_NAME)],
              indicator(foldkitConfig.isChecked, isIndeterminate),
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
