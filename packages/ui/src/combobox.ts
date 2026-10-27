import { Array, Option } from 'effect'
import { Submodel } from 'foldkit'
import { type Html, type HtmlBuilder, childAttributes } from 'foldkit/html'

import { Combobox as FoldkitCombobox } from '@foldkit/ui'

import * as Button from './button'
import { cn } from './cn'
import * as Icon from './icon'
import * as Listbox from './listbox'

/**
 * Combobox: the shadcn Mira combobox over Foldkit's `Combobox` Submodel.
 *
 * The Model, Messages, `init` and the update helpers are Foldkit's own; this
 * module replaces the view. `create` returns Foldkit's single-selection bundle
 * and `createMulti` its multi-selection bundle, each with a view that takes the
 * same inputs minus the class names, which it supplies: an input group (the
 * input and a ghost toggle button) that rings on `data-invalid`, and a panel
 * and items shared with `Listbox` (`data-active`, `data-selected`,
 * `data-disabled`). Pass `isAnimated: true` to `init` and the panel fades and
 * scales through Foldkit's `data-closed` lifecycle.
 *
 *   const ModelCombobox = Combobox.create<ModelId>()
 *
 * The parent owns the selection and the filtering: pass the filtered `items`
 * and `restingInputValue` on every render, and fold `Selected` and
 * `ClearedSelection` into the selection. Foldkit removes the panel when
 * `items` is empty, so `emptyContent` renders the "No results" row beneath the
 * input instead.
 */

export {
  Model,
  Message,
  OutMessage,
  init,
  inputId,
  type AnchorConfig,
  type InitConfig,
  type ClearedSelection,
  type Selected,
  type SelectedItem,
} from '@foldkit/ui/combobox'

const WRAPPER_CLASS_NAME = 'relative w-full'

const FOLDKIT_WRAPPER_CLASS_NAME = 'relative'

const INPUT_GROUP_CLASS_NAME =
  'group/input-group relative flex h-7 w-full min-w-0 items-center rounded-md border border-input bg-input/20 transition-colors outline-none has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring/30 has-data-invalid:border-destructive has-data-invalid:ring-2 has-data-invalid:ring-destructive/20 dark:bg-input/30 dark:has-data-invalid:ring-destructive/40'

const INPUT_CLASS_NAME =
  'h-7 w-full min-w-0 flex-1 rounded-none border-0 bg-transparent py-0.5 pr-1.5 pl-2 text-sm shadow-none ring-0 outline-none placeholder:text-muted-foreground focus-visible:ring-0 data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50 md:text-xs/relaxed dark:bg-transparent'

const TOGGLE_CLASS_NAME = 'mr-[0.225rem] shadow-none'

const TOGGLE_ICON_CLASS_NAME =
  'pointer-events-none size-3.5 text-muted-foreground'

const ITEMS_CLASS_NAME = 'min-w-[calc(var(--button-width)+--spacing(7))]'

const EMPTY_CLASS_NAME =
  'absolute inset-x-0 top-full z-50 mt-1.5 rounded-lg bg-popover py-2 text-center text-xs/relaxed text-muted-foreground shadow-md ring-1 ring-foreground/10'

const DEFAULT_ANCHOR: FoldkitCombobox.AnchorConfig = {
  ...Listbox.DEFAULT_ANCHOR,
  gap: 6,
}

const DEFAULT_TOGGLE_LABEL = 'Toggle suggestions'

type StyledInputs<Item extends string> = Readonly<{
  itemToContent: (item: Item, context: Listbox.ItemContext) => Html
  groupToHeading?: (groupKey: string) => Html | undefined
  /** Shows the toggle button at the end of the input. Defaults to true. */
  isToggleVisible?: boolean
  toggleLabel?: string
  /** Rendered as the "No results" row while the panel is open and `items` is empty. */
  emptyContent?: ReadonlyArray<Html | string>
  inputClassName?: string
  inputWrapperClassName?: string
  buttonClassName?: string
  itemClassName?: string
  itemsClassName?: string
  className?: string
}>

type StyledKeys =
  | 'itemToConfig'
  | 'groupToHeading'
  | 'inputClassName'
  | 'inputWrapperClassName'
  | 'buttonContent'
  | 'buttonClassName'
  | 'itemsClassName'
  | 'backdropClassName'
  | 'separatorClassName'
  | 'groupClassName'
  | 'className'

type CommonInputs<Item extends string> = Omit<
  FoldkitCombobox.BaseViewInputsCommon<Item>,
  StyledKeys
> &
  StyledInputs<Item>

export type ViewInputs<Item extends string> = CommonInputs<Item> &
  Readonly<{ maybeSelectedValue: Option.Option<Item> }>

export type MultiViewInputs<Item extends string> = CommonInputs<Item> &
  Readonly<{ selectedValues: ReadonlyArray<Item> }>

export type Bundle<Item extends string = string> = Omit<
  FoldkitCombobox.Bundle<Item>,
  'view'
> &
  Readonly<{
    view: Submodel.View<
      FoldkitCombobox.Model,
      FoldkitCombobox.Message,
      ViewInputs<Item>
    >
  }>

export type MultiBundle<Item extends string = string> = Omit<
  FoldkitCombobox.Multi.Bundle<Item>,
  'view'
> &
  Readonly<{
    view: Submodel.View<
      FoldkitCombobox.Multi.Model,
      FoldkitCombobox.Message,
      MultiViewInputs<Item>
    >
  }>

const foldkitInputs = <Item extends string>(
  inputs: CommonInputs<Item>,
  h: HtmlBuilder<FoldkitCombobox.Message>,
): FoldkitCombobox.BaseViewInputsCommon<Item> => {
  const {
    itemToContent,
    groupToHeading,
    isToggleVisible = true,
    toggleLabel = DEFAULT_TOGGLE_LABEL,
    emptyContent: _emptyContent,
    inputClassName,
    inputWrapperClassName,
    buttonClassName,
    buttonAttributes = [],
    itemClassName,
    itemsClassName,
    className: _className,
    ...passthroughInputs
  } = inputs

  return {
    anchor: DEFAULT_ANCHOR,
    ...passthroughInputs,
    itemToConfig: Listbox.toItemConfig({ itemToContent, itemClassName }, h),
    groupToHeading: Listbox.toGroupHeading(groupToHeading),
    inputClassName: cn(INPUT_CLASS_NAME, inputClassName),
    inputWrapperClassName: cn(INPUT_GROUP_CLASS_NAME, inputWrapperClassName),
    itemsClassName: cn(
      Listbox.ITEMS_CLASS_NAME,
      ITEMS_CLASS_NAME,
      itemsClassName,
    ),
    backdropClassName: Listbox.BACKDROP_CLASS_NAME,
    separatorClassName: Listbox.SEPARATOR_CLASS_NAME,
    className: FOLDKIT_WRAPPER_CLASS_NAME,
    ...(isToggleVisible
      ? {
          buttonContent: Icon.chevronDown(TOGGLE_ICON_CLASS_NAME),
          buttonClassName: Button.className({
            variant: 'ghost',
            size: 'icon-sm',
            className: cn(TOGGLE_CLASS_NAME, buttonClassName),
          }),
          buttonAttributes: [
            ...childAttributes([h.AriaLabel(toggleLabel)]),
            ...buttonAttributes,
          ],
        }
      : {}),
  }
}

const withEmptyRow = (
  combobox: Html,
  model: FoldkitCombobox.Model,
  inputs: Readonly<{
    items: ReadonlyArray<string>
    emptyContent?: ReadonlyArray<Html | string>
    className?: string
  }>,
  h: HtmlBuilder<FoldkitCombobox.Message>,
): Html => {
  const { items, emptyContent = [], className } = inputs
  const emptyRowContent =
    model.isOpen && Array.isReadonlyArrayEmpty(items) ? emptyContent : []

  return h.div(
    [h.Class(cn(WRAPPER_CLASS_NAME, className))],
    [
      combobox,
      h.div(
        [
          h.Role('status'),
          h.Class(
            Array.isReadonlyArrayNonEmpty(emptyRowContent)
              ? EMPTY_CLASS_NAME
              : 'sr-only',
          ),
        ],
        emptyRowContent,
      ),
    ],
  )
}

export const create = <Item extends string = string>(): Bundle<Item> => {
  // NOTE: This factory wraps Foldkit's, so consumers call `Combobox.create` at
  // module scope exactly as the rule asks; the inner call shares that scope.
  // oxlint-disable-next-line foldkit/selection-submodel-factory-at-module-scope
  const bundle = FoldkitCombobox.create<Item>()

  const view = Submodel.defineView<
    FoldkitCombobox.Model,
    FoldkitCombobox.Message,
    ViewInputs<Item>
  >((model, inputs, h) =>
    withEmptyRow(
      bundle.view(
        model,
        {
          ...foldkitInputs(inputs, h),
          maybeSelectedValue: inputs.maybeSelectedValue,
        },
        h,
      ),
      model,
      inputs,
      h,
    ),
  )

  return {
    update: bundle.update,
    selectItem: bundle.selectItem,
    open: bundle.open,
    close: bundle.close,
    view,
  }
}

export const createMulti = <
  Item extends string = string,
>(): MultiBundle<Item> => {
  // NOTE: This factory wraps Foldkit's, so consumers call `Combobox.createMulti`
  // at module scope exactly as the rule asks; the inner call shares that scope.
  // oxlint-disable-next-line foldkit/selection-submodel-factory-at-module-scope
  const bundle = FoldkitCombobox.Multi.create<Item>()

  const view = Submodel.defineView<
    FoldkitCombobox.Multi.Model,
    FoldkitCombobox.Message,
    MultiViewInputs<Item>
  >((model, inputs, h) =>
    withEmptyRow(
      bundle.view(
        model,
        {
          ...foldkitInputs(inputs, h),
          selectedValues: inputs.selectedValues,
        },
        h,
      ),
      model,
      inputs,
      h,
    ),
  )

  return {
    update: bundle.update,
    selectItem: bundle.selectItem,
    open: bundle.open,
    close: bundle.close,
    view,
  }
}
