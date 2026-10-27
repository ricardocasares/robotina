import { Option, Predicate } from 'effect'
import { Submodel } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Listbox as FoldkitListbox } from '@foldkit/ui'

import { cn } from './cn'
import * as Icon from './icon'

/**
 * Listbox: the shadcn Mira select over Foldkit's `Listbox` Submodel.
 *
 * The Model, Messages, `init` and the update helpers are Foldkit's own; this
 * module replaces the view. `create` returns Foldkit's single-selection bundle
 * and `createMulti` its multi-selection bundle, each with a view that takes the
 * same inputs minus the class names, which it supplies: the trigger is Mira's
 * select trigger (`data-invalid`, `data-disabled`), the panel is a
 * popover surface as wide as the trigger (`w-(--button-width)`), and items
 * style `data-active`, `data-selected` (a check mark) and `data-disabled`. Pass
 * `isAnimated: true` to `init` and the panel fades and scales through
 * Foldkit's `data-closed` lifecycle.
 *
 *   const PlanListbox = Listbox.create<Plan>()
 *
 * The parent owns the selection: pass it in as `maybeSelectedValue` (a single
 * Listbox) or `selectedValues` (a multiple one) and fold the `Selected`
 * OutMessage into it. A multiple Listbox uses the same `Model` and `init`.
 */

export {
  Model,
  Message,
  OutMessage,
  init,
  buttonId,
  type AnchorConfig,
  type InitConfig,
  type Selected,
  type SelectedItem,
} from '@foldkit/ui/listbox'

export type Size = 'default' | 'sm'

export type ItemContext = Readonly<{
  isActive: boolean
  isDisabled: boolean
  isReadOnly: boolean
  isSelected: boolean
}>

const WRAPPER_CLASS_NAME = 'relative inline-block'

const TRIGGER_CLASS_NAME =
  "flex w-fit items-center justify-between gap-1.5 rounded-md border border-input bg-input/20 px-2 py-1.5 text-xs/relaxed whitespace-nowrap transition-colors outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-invalid:border-destructive data-invalid:ring-2 data-invalid:ring-destructive/20 dark:bg-input/30 dark:hover:bg-input/50 dark:data-invalid:border-destructive/50 dark:data-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5"

const TRIGGER_SIZE_CLASS_NAME: Record<Size, string> = {
  default: 'h-7',
  sm: 'h-6',
}

const VALUE_CLASS_NAME = 'line-clamp-1 flex items-center gap-1.5'

const PLACEHOLDER_CLASS_NAME = 'text-muted-foreground'

const CHEVRON_CLASS_NAME = 'pointer-events-none size-3.5 text-muted-foreground'

export const ITEMS_CLASS_NAME =
  'z-50 min-w-32 w-(--button-width) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition duration-100 ease-out data-closed:scale-95 data-closed:opacity-0'

const ITEM_CLASS_NAME =
  "relative flex min-h-7 w-full cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs/relaxed outline-hidden select-none data-active:bg-accent data-active:text-accent-foreground data-active:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5"

const ITEM_INDICATOR_CLASS_NAME =
  'pointer-events-none absolute right-2 flex items-center justify-center'

const ITEM_TEXT_CLASS_NAME = 'flex items-center gap-2'

const HEADING_CLASS_NAME = 'px-2 py-1.5 text-xs text-muted-foreground'

export const SEPARATOR_CLASS_NAME =
  'pointer-events-none -mx-1 my-1 h-px bg-border/50'

export const BACKDROP_CLASS_NAME = 'fixed inset-0 z-0'

export const DEFAULT_ANCHOR: FoldkitListbox.AnchorConfig = {
  placement: 'bottom-start',
  gap: 4,
  padding: 8,
}

const itemContent = <Message>(
  content: Html,
  isSelected: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('contents')],
    [
      h.span(
        [h.Class(ITEM_INDICATOR_CLASS_NAME)],
        [isSelected ? Icon.check('') : h.empty],
      ),
      h.span([h.Class(ITEM_TEXT_CLASS_NAME)], [content]),
    ],
  )

/**
 * The `itemToConfig` Foldkit asks for: the option classes, the content, and a
 * check mark pinned to the right edge while the option is selected. Shared with
 * `Combobox`.
 */
export const toItemConfig =
  <Item, Message>(
    options: Readonly<{
      itemToContent: (item: Item, context: ItemContext) => Html
      itemClassName: string | undefined
    }>,
    h: HtmlBuilder<Message>,
  ) =>
  (item: Item, context: ItemContext) => ({
    className: cn(ITEM_CLASS_NAME, options.itemClassName),
    content: itemContent(
      options.itemToContent(item, context),
      context.isSelected,
      h,
    ),
  })

/**
 * The `groupToHeading` Foldkit asks for: the heading content in the label
 * classes, or no heading when the group has none. Shared with `Combobox`.
 */
export const toGroupHeading =
  (groupToHeading: ((groupKey: string) => Html | undefined) | undefined) =>
  (groupKey: string) => {
    const content = Predicate.isUndefined(groupToHeading)
      ? undefined
      : groupToHeading(groupKey)
    return Predicate.isUndefined(content)
      ? undefined
      : { content, className: HEADING_CLASS_NAME }
  }

type StyledInputs<Item extends string> = Readonly<{
  groupToHeading?: (groupKey: string) => Html | undefined
  /** The value shown in the trigger. `None` shows the placeholder instead. */
  maybeButtonContent: Option.Option<Html>
  placeholder?: ReadonlyArray<Html | string>
  size?: Size
  buttonClassName?: string
  itemClassName?: string
  itemsClassName?: string
  className?: string
}> & {
  itemToContent(item: Item, context: ItemContext): Html
}

type StyledKeys =
  | 'itemToConfig'
  | 'groupToHeading'
  | 'buttonContent'
  | 'buttonClassName'
  | 'itemsClassName'
  | 'backdropClassName'
  | 'separatorClassName'
  | 'groupClassName'
  | 'className'

type ItemKeys = 'items' | 'isItemDisabled' | 'itemToSearchText' | 'itemGroupKey'

type ItemInputs<Item extends string> = Readonly<{
  items: ReadonlyArray<Item>
}> & {
  isItemDisabled?(item: Item, index: number): boolean
  itemToSearchText?(item: Item, index: number): string
  itemGroupKey?(item: Item, index: number): string
}

type CommonInputs<Item extends string> = Omit<
  FoldkitListbox.BaseViewInputsCommon<unknown>,
  StyledKeys | ItemKeys
> &
  ItemInputs<Item> &
  StyledInputs<Item>

export type ViewInputs<Item extends string> = CommonInputs<Item> &
  Readonly<{ maybeSelectedValue: Option.Option<Item> }>

export type MultiViewInputs<Item extends string> = CommonInputs<Item> &
  Readonly<{ selectedValues: ReadonlyArray<Item> }>

export type Bundle<Item extends string = string> = Omit<
  FoldkitListbox.Bundle<Item, Item>,
  'view'
> &
  Readonly<{
    view: Submodel.View<
      FoldkitListbox.Model,
      FoldkitListbox.Message,
      ViewInputs<Item>
    >
  }>

export type MultiBundle<Item extends string = string> = Omit<
  FoldkitListbox.Multi.Bundle<Item, Item>,
  'view'
> &
  Readonly<{
    view: Submodel.View<
      FoldkitListbox.Multi.Model,
      FoldkitListbox.Message,
      MultiViewInputs<Item>
    >
  }>

const foldkitInputs = (
  inputs: CommonInputs<string>,
  h: HtmlBuilder<FoldkitListbox.Message>,
): FoldkitListbox.BaseViewInputsCommon<string> => {
  const {
    itemToContent,
    groupToHeading,
    maybeButtonContent,
    placeholder = [],
    size = 'default',
    buttonClassName,
    itemClassName,
    itemsClassName,
    className,
    ...passthroughInputs
  } = inputs

  return {
    anchor: DEFAULT_ANCHOR,
    ...passthroughInputs,
    itemToConfig: toItemConfig({ itemToContent, itemClassName }, h),
    groupToHeading: toGroupHeading(groupToHeading),
    buttonContent: h.div(
      [h.Class('contents')],
      [
        h.span(
          [h.Class(VALUE_CLASS_NAME)],
          Option.match(maybeButtonContent, {
            onNone: () => [
              h.span([h.Class(PLACEHOLDER_CLASS_NAME)], placeholder),
            ],
            onSome: content => [content],
          }),
        ),
        Icon.chevronDown(CHEVRON_CLASS_NAME),
      ],
    ),
    buttonClassName: cn(
      TRIGGER_CLASS_NAME,
      TRIGGER_SIZE_CLASS_NAME[size],
      buttonClassName,
    ),
    itemsClassName: cn(ITEMS_CLASS_NAME, itemsClassName),
    backdropClassName: BACKDROP_CLASS_NAME,
    separatorClassName: SEPARATOR_CLASS_NAME,
    className: cn(WRAPPER_CLASS_NAME, className),
  }
}

const foldkitBundle = FoldkitListbox.create<string>()

const foldkitMultiBundle = FoldkitListbox.Multi.create<string>()

const view = Submodel.defineView<
  FoldkitListbox.Model,
  FoldkitListbox.Message,
  ViewInputs<string>
>((model, inputs, h) =>
  foldkitBundle.view(
    model,
    {
      ...foldkitInputs(inputs, h),
      maybeSelectedValue: inputs.maybeSelectedValue,
    },
    h,
  ),
)

const multiView = Submodel.defineView<
  FoldkitListbox.Multi.Model,
  FoldkitListbox.Message,
  MultiViewInputs<string>
>((model, inputs, h) =>
  foldkitMultiBundle.view(
    model,
    {
      ...foldkitInputs(inputs, h),
      selectedValues: inputs.selectedValues,
    },
    h,
  ),
)

export const create = <Item extends string = string>(): Bundle<Item> => {
  // NOTE: This factory wraps Foldkit's, so consumers call `Listbox.create` at
  // module scope exactly as the rule asks; the inner call shares that scope.
  // The update and the programmatic helpers carry the `Item` type. The view is
  // written once over strings, because Foldkit's view inputs end in a
  // conditional type that TypeScript cannot resolve for a generic `Item`.
  // oxlint-disable-next-line foldkit/selection-submodel-factory-at-module-scope
  const bundle = FoldkitListbox.create<Item, Item>()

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
  // NOTE: This factory wraps Foldkit's, so consumers call `Listbox.createMulti`
  // at module scope exactly as the rule asks; the inner call shares that scope.
  // oxlint-disable-next-line foldkit/selection-submodel-factory-at-module-scope
  const bundle = FoldkitListbox.Multi.create<Item, Item>()

  return {
    update: bundle.update,
    selectItem: bundle.selectItem,
    open: bundle.open,
    close: bundle.close,
    view: multiView,
  }
}
