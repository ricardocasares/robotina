import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { Button as FoldkitButton } from '@foldkit/ui'

import { cn } from './cn'

/**
 * Toggle: the shadcn Mira toggle and toggle group over Foldkit's `Button`.
 *
 * Foldkit has no toggle component, so `view` renders a `<button>` with
 * Foldkit's `Button` attribute bundle (type, tabindex, `aria-disabled`,
 * `data-disabled`, the click handler) and adds `aria-pressed` plus a
 * `data-pressed` hook while pressed. The parent keeps `isPressed` in its Model
 * and handles the `onToggle` Message, which carries the new state. `group`
 * lays toggles out in a row or a column; with `spacing: 0` they join into one
 * segmented control whose outer corners are rounded.
 *
 *   Toggle.view(
 *     {
 *       isPressed: model.isMuted,
 *       onToggle: isPressed => ToggledMute({ isPressed }),
 *       variant: 'outline',
 *       children: ['Mute'],
 *     },
 *     h,
 *   )
 *
 * Every toggle carries `data-variant` and `data-size`, which is how a joined
 * outline group collapses the borders between neighbours.
 */

export type Variant = 'default' | 'outline'

export type Size = 'default' | 'sm' | 'lg'

export type Orientation = 'horizontal' | 'vertical'

export type Spacing = 0 | 1 | 2 | 3 | 4

const BASE_CLASS_NAME =
  "group/toggle inline-flex items-center justify-center gap-1 rounded-md text-xs font-medium whitespace-nowrap transition-all outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 data-disabled:pointer-events-none data-disabled:opacity-50 data-pressed:bg-muted [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

const VARIANT_CLASS_NAME: Record<Variant, string> = {
  default: 'bg-transparent',
  outline: 'border border-input bg-transparent hover:bg-muted',
}

const SIZE_CLASS_NAME: Record<Size, string> = {
  default:
    'h-7 min-w-7 px-2 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5',
  sm: "h-6 min-w-6 rounded-[min(var(--radius-md),8px)] px-2 text-[0.625rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
  lg: 'h-8 min-w-8 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
}

const JOINED_ITEM_CLASS_NAME =
  'shrink-0 group-data-[spacing=0]/toggle-group:rounded-none group-data-[spacing=0]/toggle-group:px-2 focus:z-10 focus-visible:z-10 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-end]:pr-1.5 group-data-[spacing=0]/toggle-group:has-data-[icon=inline-start]:pl-1.5 group-data-[spacing=0]/toggle-group:group-data-horizontal/toggle-group:first:rounded-l-md group-data-[spacing=0]/toggle-group:group-data-vertical/toggle-group:first:rounded-t-md group-data-[spacing=0]/toggle-group:group-data-horizontal/toggle-group:last:rounded-r-md group-data-[spacing=0]/toggle-group:group-data-vertical/toggle-group:last:rounded-b-md group-data-[spacing=0]/toggle-group:group-data-horizontal/toggle-group:data-[variant=outline]:border-l-0 group-data-[spacing=0]/toggle-group:group-data-vertical/toggle-group:data-[variant=outline]:border-t-0 group-data-[spacing=0]/toggle-group:group-data-horizontal/toggle-group:data-[variant=outline]:first:border-l group-data-[spacing=0]/toggle-group:group-data-vertical/toggle-group:data-[variant=outline]:first:border-t'

const GROUP_CLASS_NAME =
  'group/toggle-group flex w-fit flex-row items-center rounded-md data-[size=sm]:rounded-[min(var(--radius-md),8px)] data-vertical:flex-col data-vertical:items-stretch'

const GROUP_GAP_CLASS_NAME: Record<Spacing, string> = {
  0: 'gap-0',
  1: 'gap-1',
  2: 'gap-2',
  3: 'gap-3',
  4: 'gap-4',
}

export type ClassNameOptions = Readonly<{
  variant?: Variant | undefined
  size?: Size | undefined
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(
    BASE_CLASS_NAME,
    VARIANT_CLASS_NAME[options.variant ?? 'default'],
    SIZE_CLASS_NAME[options.size ?? 'default'],
    JOINED_ITEM_CLASS_NAME,
    options.className,
  )

export type ViewConfig<Message> = Omit<
  FoldkitButton.ViewConfig<Message>,
  'toView' | 'onClick'
> &
  Readonly<{
    isPressed: boolean
    onToggle: (isPressed: boolean) => Message
    children: ReadonlyArray<Html | string>
    variant?: Variant
    size?: Size
    className?: string
    /** Spread after the bundle and the classes, so a later attribute wins. */
    attributes?: ReadonlyArray<Attribute<Message>>
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    isPressed,
    onToggle,
    children,
    variant = 'default',
    size = 'default',
    className: extraClassName,
    attributes = [],
    ...foldkitConfig
  } = config

  return FoldkitButton.view(
    {
      ...foldkitConfig,
      onClick: onToggle(!isPressed),
      toView: ({ button }) =>
        h.button(
          [
            ...button,
            h.AriaPressed(isPressed ? 'true' : 'false'),
            ...(isPressed ? [h.DataAttribute('pressed', '')] : []),
            h.DataAttribute('variant', variant),
            h.DataAttribute('size', size),
            h.Class(className({ variant, size, className: extraClassName })),
            ...attributes,
          ],
          children,
        ),
    },
    h,
  )
}

export type GroupConfig<Message> = Readonly<{
  children: ReadonlyArray<Html>
  orientation?: Orientation
  spacing?: Spacing
  variant?: Variant
  size?: Size
  ariaLabel?: string
  className?: string
  /** Spread after the group's own attributes, so a later attribute wins. */
  attributes?: ReadonlyArray<Attribute<Message>>
}>

export const group = <Message>(
  config: GroupConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    children,
    orientation = 'horizontal',
    spacing = 2,
    variant,
    size,
    ariaLabel,
    className: extraClassName,
    attributes = [],
  } = config

  return h.div(
    [
      h.Role('group'),
      ...(ariaLabel === undefined ? [] : [h.AriaLabel(ariaLabel)]),
      h.DataAttribute('orientation', orientation),
      h.DataAttribute(orientation, ''),
      h.DataAttribute('spacing', String(spacing)),
      ...(variant === undefined ? [] : [h.DataAttribute('variant', variant)]),
      ...(size === undefined ? [] : [h.DataAttribute('size', size)]),
      h.Class(
        cn(GROUP_CLASS_NAME, GROUP_GAP_CLASS_NAME[spacing], extraClassName),
      ),
      ...attributes,
    ],
    children,
  )
}
