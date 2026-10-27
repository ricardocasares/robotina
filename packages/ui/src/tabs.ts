import { Array, String, pipe } from 'effect'
import { Submodel } from 'foldkit'
import type { Html } from 'foldkit/html'

import { Tabs as FoldkitTabs } from '@foldkit/ui'
import type {
  Bundle as FoldkitBundle,
  ViewInputs as FoldkitViewInputs,
} from '@foldkit/ui/tabs'

import { cn } from './cn'

/**
 * Tabs: the shadcn Mira tabs over Foldkit's `Tabs` Submodel.
 *
 * The Model, Messages, `init` and `OutMessage` are Foldkit's own; this module
 * replaces the view. `create` returns Foldkit's bundle with a view that takes
 * the same inputs minus `toView`: you give it the tab values, the active one,
 * and what goes in each tab and panel. The tab list is `filled` (a muted
 * pill) or `line` (an underline), and `data-selected` marks the active tab.
 * The parent owns the active value: fold the `Selected` OutMessage into it.
 *
 *   const ChatTabs = Tabs.create<ChatTab>()
 */

export {
  Model,
  Message,
  OutMessage,
  Orientation,
  PanelMount,
  FocusTab,
  init,
  type ActivationMode,
  type InitConfig,
  type Selected,
} from '@foldkit/ui/tabs'

export type Variant = 'default' | 'line'

export type TabContext = Readonly<{ isActive: boolean; isDisabled: boolean }>

const ROOT_CLASS_NAME = 'group/tabs flex gap-2 data-horizontal:flex-col'

const LIST_CLASS_NAME =
  'group/tabs-list inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none'

const LIST_VARIANT_CLASS_NAME: Record<Variant, string> = {
  default: 'bg-muted',
  line: 'gap-1 bg-transparent',
}

const TAB_CLASS_NAME = [
  "relative inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-foreground/60 transition-all group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start group-data-vertical/tabs:py-[calc(--spacing(1.25))] hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring data-disabled:pointer-events-none data-disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 dark:text-muted-foreground dark:hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  'group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-selected:bg-transparent dark:group-data-[variant=line]/tabs-list:data-selected:border-transparent dark:group-data-[variant=line]/tabs-list:data-selected:bg-transparent',
  'data-selected:bg-background data-selected:text-foreground dark:data-selected:border-input dark:data-selected:bg-input/30 dark:data-selected:text-foreground',
  'after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-selected:after:opacity-100',
]

const PANEL_CLASS_NAME = 'flex-1 text-xs/relaxed outline-none'

export type ViewInputs<Value extends string = string> = Omit<
  FoldkitViewInputs<Value>,
  'toView'
> &
  Readonly<{
    tabToContent: (
      value: Value,
      context: TabContext,
    ) => ReadonlyArray<Html | string>
    panelToContent: (value: Value) => ReadonlyArray<Html | string>
    variant?: Variant
    listClassName?: string
    tabClassName?: string
    panelClassName?: string
    className?: string
  }>

export type Bundle<Value extends string = string> = Omit<
  FoldkitBundle<Value>,
  'view'
> &
  Readonly<{
    view: Submodel.View<
      FoldkitTabs.Model,
      FoldkitTabs.Message,
      ViewInputs<Value>
    >
  }>

export const create = <Value extends string = string>(): Bundle<Value> => {
  // NOTE: This factory wraps Foldkit's, so consumers call `Tabs.create` at
  // module scope exactly as the rule asks; the inner call shares that scope.
  // oxlint-disable-next-line foldkit/selection-submodel-factory-at-module-scope
  const bundle = FoldkitTabs.create<Value>()

  const view = Submodel.defineView<
    FoldkitTabs.Model,
    FoldkitTabs.Message,
    ViewInputs<Value>
  >((model, inputs, h) => {
    const {
      tabToContent,
      panelToContent,
      variant = 'default',
      listClassName,
      tabClassName,
      panelClassName,
      className,
      ...foldkitInputs
    } = inputs

    const orientation = String.toLowerCase(
      foldkitInputs.orientation ?? 'Horizontal',
    )
    const panelMount = foldkitInputs.panelMount ?? 'ActiveOnly'

    return bundle.view(
      model,
      {
        ...foldkitInputs,
        toView: ({ tablist, tabs }) =>
          h.div(
            [
              h.DataAttribute('slot', 'tabs'),
              h.DataAttribute('orientation', orientation),
              h.DataAttribute(orientation, ''),
              h.Class(cn(ROOT_CLASS_NAME, className)),
            ],
            [
              h.div(
                [
                  ...tablist,
                  h.DataAttribute('slot', 'tabs-list'),
                  h.DataAttribute('variant', variant),
                  h.Class(
                    cn(
                      LIST_CLASS_NAME,
                      LIST_VARIANT_CLASS_NAME[variant],
                      listClassName,
                    ),
                  ),
                ],
                pipe(
                  tabs,
                  Array.map(tab =>
                    h.button(
                      [
                        ...tab.tab,
                        h.DataAttribute('slot', 'tabs-trigger'),
                        h.Class(cn(TAB_CLASS_NAME, tabClassName)),
                      ],
                      tabToContent(tab.value, {
                        isActive: tab.isActive,
                        isDisabled: tab.isDisabled,
                      }),
                    ),
                  ),
                ),
              ),
              ...pipe(
                tabs,
                Array.filter(tab => panelMount === 'All' || tab.isActive),
                Array.map(tab =>
                  h.div(
                    [
                      ...tab.panel,
                      h.DataAttribute('slot', 'tabs-content'),
                      ...(tab.isActive ? [] : [h.Hidden(true)]),
                      h.Class(cn(PANEL_CLASS_NAME, panelClassName)),
                    ],
                    panelToContent(tab.value),
                  ),
                ),
              ),
            ],
          ),
      },
      h,
    )
  })

  return { update: bundle.update, view }
}
