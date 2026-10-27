import { Array, Predicate } from 'effect'
import { Submodel } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { RadioGroup as FoldkitRadioGroup } from '@foldkit/ui'
import type {
  Bundle as FoldkitBundle,
  OptionInfo as FoldkitOptionInfo,
  ViewInputs as FoldkitViewInputs,
} from '@foldkit/ui/radioGroup'

import { cn } from './cn'

/**
 * RadioGroup: the shadcn Mira radio group over Foldkit's `RadioGroup` Submodel.
 *
 * The Model, Messages, `init` and `FocusOption` are Foldkit's own; this module
 * replaces the view. `create<Value>()` returns Foldkit's bundle with a view
 * that takes the same inputs minus `toView`, which it supplies: it lays the
 * options out in a `grid gap-3` (vertical) or a wrapping row (horizontal),
 * draws each option as a round button with an inner dot, and renders the label
 * and an optional description from the `optionToLabel` and `optionToDescription`
 * slots. It styles `data-checked`, `data-disabled` and `data-readonly`; the
 * label is clickable and selects its option like the button does.
 *
 *   const Plan = RadioGroup.create<'Starter' | 'Pro'>()
 *   h.submodel({
 *     slotId: 'plan', model: model.plan, view: Plan.view,
 *     viewInputs: { options, selectedValue, ariaLabel: 'Plan', optionToLabel },
 *     toParentMessage: message => GotPlanMessage({ message }),
 *   })
 */

export {
  Model,
  Message,
  OutMessage,
  Orientation,
  FocusOption,
  init,
  type InitConfig,
  type Selected,
  type SelectedOption,
  type FocusedOption,
} from '@foldkit/ui/radioGroup'

const GROUP_CLASS_NAME: Record<FoldkitRadioGroup.Orientation, string> = {
  Vertical: 'grid w-full gap-3',
  Horizontal: 'flex w-full flex-wrap gap-x-4 gap-y-3',
}

const OPTION_CLASS_NAME = 'flex gap-2'

const OPTION_WITH_DESCRIPTION_CLASS_NAME = 'items-start [&>[role=radio]]:mt-px'

const OPTION_WITHOUT_DESCRIPTION_CLASS_NAME = 'items-center'

const RADIO_CLASS_NAME =
  'group/radio-group-item relative flex aspect-square size-4 shrink-0 rounded-full border border-input outline-none after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:cursor-not-allowed data-readonly:cursor-default dark:bg-input/30 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary'

const INDICATOR_CLASS_NAME = 'flex size-4 items-center justify-center'

const DOT_CLASS_NAME =
  'absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-foreground'

const LABEL_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none'

const DESCRIPTION_CLASS_NAME =
  'text-left text-xs/relaxed leading-normal font-normal text-muted-foreground'

export type ViewInputs<Value extends string = string> = Omit<
  FoldkitViewInputs<Value>,
  'toView' | 'hasOptionDescription'
> &
  Readonly<{
    optionToLabel: (value: Value) => ReadonlyArray<Html | string>
    optionToDescription?: (
      value: Value,
    ) => ReadonlyArray<Html | string> | undefined
    className?: string
  }>

export type Bundle<Value extends string = string> = Omit<
  FoldkitBundle<Value>,
  'view'
> &
  Readonly<{
    view: Submodel.View<
      FoldkitRadioGroup.Model,
      FoldkitRadioGroup.Message,
      ViewInputs<Value>
    >
  }>

const optionView = <Value extends string>(
  option: FoldkitOptionInfo<Value>,
  label: ReadonlyArray<Html | string>,
  maybeDescription: ReadonlyArray<Html | string> | undefined,
  h: HtmlBuilder<FoldkitRadioGroup.Message>,
): Html => {
  const hasDescription = Predicate.isNotUndefined(maybeDescription)
  const isSelectable = !option.isDisabled && !option.isReadOnly

  return h.div(
    [
      h.Class(
        cn(
          OPTION_CLASS_NAME,
          hasDescription
            ? OPTION_WITH_DESCRIPTION_CLASS_NAME
            : OPTION_WITHOUT_DESCRIPTION_CLASS_NAME,
          option.isDisabled && 'opacity-50',
        ),
      ),
    ],
    [
      h.button(
        [...option.option, h.Class(RADIO_CLASS_NAME)],
        option.isSelected
          ? [
              h.span(
                [h.Class(INDICATOR_CLASS_NAME)],
                [h.span([h.Class(DOT_CLASS_NAME)])],
              ),
            ]
          : [],
      ),
      h.div(
        [h.Class('grid gap-1')],
        [
          h.label(
            [
              ...option.label,
              ...(isSelectable
                ? [
                    h.OnClick(
                      FoldkitRadioGroup.Message.SelectedOption({
                        index: option.index,
                        value: option.value,
                      }),
                    ),
                  ]
                : []),
              h.Class(LABEL_CLASS_NAME),
            ],
            label,
          ),
          hasDescription
            ? h.p(
                [...option.description, h.Class(DESCRIPTION_CLASS_NAME)],
                maybeDescription,
              )
            : h.empty,
        ],
      ),
    ],
  )
}

export const create = <Value extends string = string>(): Bundle<Value> => {
  // NOTE: This factory wraps Foldkit's, so consumers call `RadioGroup.create`
  // at module scope exactly as the rule asks; the inner call shares that scope.
  // oxlint-disable-next-line foldkit/selection-submodel-factory-at-module-scope
  const bundle = FoldkitRadioGroup.create<Value>()

  const view = Submodel.defineView<
    FoldkitRadioGroup.Model,
    FoldkitRadioGroup.Message,
    ViewInputs<Value>
  >((model, inputs, h) => {
    const { optionToLabel, optionToDescription, className, ...foldkitInputs } =
      inputs

    const descriptionOf = (
      value: Value,
    ): ReadonlyArray<Html | string> | undefined =>
      Predicate.isUndefined(optionToDescription)
        ? undefined
        : optionToDescription(value)

    return bundle.view(
      model,
      {
        ...foldkitInputs,
        hasOptionDescription: value =>
          Predicate.isNotUndefined(descriptionOf(value)),
        toView: ({ group, options, hiddenInput }) =>
          h.div(
            [
              ...group,
              h.Class(
                cn(
                  GROUP_CLASS_NAME[foldkitInputs.orientation ?? 'Vertical'],
                  className,
                ),
              ),
            ],
            [
              ...Array.map(options, option =>
                optionView(
                  option,
                  optionToLabel(option.value),
                  descriptionOf(option.value),
                  h,
                ),
              ),
              Array.isReadonlyArrayNonEmpty(hiddenInput)
                ? h.input([...hiddenInput])
                : h.empty,
            ],
          ),
      },
      h,
    )
  })

  return { update: bundle.update, view }
}
