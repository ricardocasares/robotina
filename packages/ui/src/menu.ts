import { Predicate } from 'effect'
import { Submodel } from 'foldkit'
import type { Html } from 'foldkit/html'

import { Menu as FoldkitMenu } from '@foldkit/ui'
import type {
  Bundle as FoldkitBundle,
  ViewInputs as FoldkitViewInputs,
} from '@foldkit/ui/menu'

import * as Button from './button'
import { cn } from './cn'

/**
 * Menu: the shadcn Mira dropdown menu over Foldkit's `Menu` Submodel.
 *
 * The Model, Messages, `init` and the update helpers are Foldkit's own; this
 * module replaces the view. `create` returns Foldkit's bundle with a view that
 * takes the same inputs minus the class names, which it supplies: the trigger
 * is a `Button` (outline by default, `data-open` while the menu is open), the
 * panel is a popover surface, and items style `data-active` and
 * `data-disabled`. Pass `isAnimated: true` to `init` and the panel fades and
 * scales through Foldkit's `data-closed` lifecycle.
 *
 * `ITEM_CLASS_NAME`, `HEADING_CLASS_NAME` and `SEPARATOR_CLASS_NAME` are the
 * look of its parts, for a `Popover` that reads as a menu but holds what a
 * menu's items cannot, such as a slider. A row styled so takes its own
 * `hover:` and `focus-visible:` states, as Foldkit sets `data-active` only on
 * a menu's own items.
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
} from '@foldkit/ui/menu'

export type ItemVariant = 'default' | 'destructive'

export type ItemContext = Readonly<{ isActive: boolean; isDisabled: boolean }>

const WRAPPER_CLASS_NAME = 'relative inline-block'

const ITEMS_CLASS_NAME =
  'z-50 min-w-32 overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden transition duration-100 ease-out data-closed:scale-95 data-closed:opacity-0'

export const ITEM_CLASS_NAME =
  "relative flex min-h-7 cursor-default items-center gap-2 rounded-md px-2 py-1 text-xs/relaxed outline-hidden select-none data-active:bg-accent data-active:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5"

const ITEM_VARIANT_CLASS_NAME: Record<ItemVariant, string> = {
  default: '',
  destructive:
    'text-destructive data-active:bg-destructive/10 data-active:text-destructive dark:data-active:bg-destructive/20 [&_svg]:text-destructive',
}

export const HEADING_CLASS_NAME = 'px-2 py-1.5 text-xs text-muted-foreground'

export const SEPARATOR_CLASS_NAME = '-mx-1 my-1 h-px bg-border/50'

const BACKDROP_CLASS_NAME = 'fixed inset-0 z-40'

export type ViewInputs<Item extends string> = Omit<
  FoldkitViewInputs<Item>,
  | 'itemToConfig'
  | 'groupToHeading'
  | 'buttonClassName'
  | 'itemsClassName'
  | 'backdropClassName'
  | 'separatorClassName'
  | 'groupClassName'
  | 'className'
> &
  Readonly<{
    itemToContent: (item: Item, context: ItemContext) => Html
    itemToVariant?: (item: Item) => ItemVariant
    groupToHeading?: (groupKey: string) => Html | undefined
    buttonVariant?: Button.Variant
    buttonSize?: Button.Size
    buttonClassName?: string
    itemClassName?: string
    itemsClassName?: string
    className?: string
  }>

export type Bundle<Item extends string = string> = Omit<
  FoldkitBundle<Item>,
  'view'
> &
  Readonly<{
    view: Submodel.View<
      FoldkitMenu.Model,
      FoldkitMenu.Message,
      ViewInputs<Item>
    >
  }>

export const create = <Item extends string = string>(): Bundle<Item> => {
  // NOTE: This factory wraps Foldkit's, so consumers call `Menu.create` at
  // module scope exactly as the rule asks; the inner call shares that scope.
  // oxlint-disable-next-line foldkit/selection-submodel-factory-at-module-scope
  const bundle = FoldkitMenu.create<Item>()

  const view = Submodel.defineView<
    FoldkitMenu.Model,
    FoldkitMenu.Message,
    ViewInputs<Item>
  >((model, inputs, h) => {
    const {
      itemToContent,
      itemToVariant,
      groupToHeading,
      buttonVariant,
      buttonSize,
      buttonClassName,
      itemClassName,
      itemsClassName,
      className,
      ...foldkitInputs
    } = inputs

    return bundle.view(
      model,
      {
        ...foldkitInputs,
        itemToConfig: (item, context) => ({
          className: cn(
            ITEM_CLASS_NAME,
            ITEM_VARIANT_CLASS_NAME[
              Predicate.isUndefined(itemToVariant)
                ? 'default'
                : itemToVariant(item)
            ],
            itemClassName,
          ),
          content: itemToContent(item, context),
        }),
        groupToHeading: groupKey => {
          const content = Predicate.isUndefined(groupToHeading)
            ? undefined
            : groupToHeading(groupKey)
          return Predicate.isUndefined(content)
            ? undefined
            : { content, className: HEADING_CLASS_NAME }
        },
        buttonClassName: Button.className({
          variant: buttonVariant ?? 'outline',
          size: buttonSize,
          className: buttonClassName,
        }),
        itemsClassName: cn(ITEMS_CLASS_NAME, itemsClassName),
        backdropClassName: BACKDROP_CLASS_NAME,
        separatorClassName: SEPARATOR_CLASS_NAME,
        className: cn(WRAPPER_CLASS_NAME, className),
      },
      h,
    )
  })

  return {
    update: bundle.update,
    selectItem: bundle.selectItem,
    open: bundle.open,
    close: bundle.close,
    view,
  }
}
