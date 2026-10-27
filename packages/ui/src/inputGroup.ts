import { Predicate } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Input as FoldkitInput } from '@foldkit/ui'

import * as Button from './button'
import { cn } from './cn'
import * as Input from './input'

/**
 * Input Group: the shadcn Mira input group, a text field with addons.
 *
 * Built from the same parts as `Input` (the field, Foldkit's `Input` bundle and
 * its hooks), so it takes the same config: a required `label`, an optional
 * `description` and `error`, `value`, `onInput`, `isDisabled`, `isReadOnly`,
 * `isInvalid`. On top it takes the addon slots `inlineStart` and `inlineEnd`,
 * which sit inside the border on either side of the text. Fill a slot with an
 * icon, a `text` addon (a unit, a country code), a `button` addon, or a `Kbd`
 * hint. The border, background and focus ring belong to the group, so the ring
 * lights up around the whole row when the inner input is focused
 * (`has-[input:focus-visible]`), and goes red when it is invalid.
 *
 *   InputGroup.view(
 *     {
 *       id: 'whatsapp-number',
 *       value: model.number,
 *       onInput: value => Message.UpdatedNumber({ value }),
 *       label: ['WhatsApp number'],
 *       inlineStart: [InputGroup.text({ children: ['+55'] }, h)],
 *       inlineEnd: [InputGroup.button({ children: ['Paste'], onClick: Message.ClickedPaste() }, h)],
 *     },
 *     h,
 *   )
 *
 * This covers the single-line group. Mira's block addons and textarea group are
 * not here: a multi-line composer is a different component.
 */

export type Align = 'inline-start' | 'inline-end'

export type ButtonSize = 'xs' | 'sm' | 'icon-xs' | 'icon-sm'

const GROUP_CLASS_NAME =
  'group/input-group relative flex h-7 w-full min-w-0 items-center rounded-md border border-input bg-input/20 transition-colors outline-none has-[input:focus-visible]:border-ring has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-ring/30 has-data-invalid:border-destructive has-data-invalid:ring-2 has-data-invalid:ring-destructive/20 has-data-readonly:border-dashed has-data-readonly:bg-transparent dark:bg-input/30 dark:has-data-invalid:ring-destructive/40 has-[>[data-align=inline-end]]:[&>input]:pr-1.5 has-[>[data-align=inline-start]]:[&>input]:pl-1.5'

const INPUT_CLASS_NAME =
  'flex-1 rounded-none border-0 bg-transparent shadow-none ring-0 focus-visible:ring-0 data-invalid:ring-0 dark:bg-transparent'

const ADDON_CLASS_NAME =
  "flex h-auto items-center justify-center gap-1 py-2 text-xs/relaxed font-medium text-muted-foreground select-none group-data-disabled/input-group:opacity-50 **:data-[slot=kbd]:rounded-[calc(var(--radius-sm)-2px)] **:data-[slot=kbd]:bg-muted-foreground/10 **:data-[slot=kbd]:px-1 **:data-[slot=kbd]:text-[0.625rem] [&>svg:not([class*='size-'])]:size-3.5"

const ADDON_ALIGN_CLASS_NAME: Record<Align, string> = {
  'inline-start':
    'order-first pl-2 has-[>button]:ml-[-0.275rem] has-[>kbd]:ml-[-0.275rem]',
  'inline-end':
    'order-last pr-2 has-[>button]:mr-[-0.275rem] has-[>kbd]:mr-[-0.275rem]',
}

const TEXT_CLASS_NAME =
  "flex items-center gap-2 text-xs/relaxed text-muted-foreground [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4"

const BUTTON_CLASS_NAME =
  'flex items-center gap-2 rounded-md text-xs/relaxed shadow-none'

const BUTTON_SIZE_CLASS_NAME: Record<ButtonSize, string> = {
  xs: "h-5 gap-1 rounded-[calc(var(--radius-sm)-2px)] px-1 [&_svg:not([class*='size-'])]:size-3",
  sm: 'gap-1',
  'icon-xs': 'size-6 p-0 has-[>svg]:p-0',
  'icon-sm': 'size-7 p-0 has-[>svg]:p-0',
}

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

/** The classes of the group container that wraps the input and its addons. */
export const className = (options: ClassNameOptions = {}): string =>
  cn(GROUP_CLASS_NAME, options.className)

export type PartConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export type AddonConfig = PartConfig &
  Readonly<{
    align?: Align
  }>

export const addon = <Message>(
  config: AddonConfig,
  h: HtmlBuilder<Message>,
): Html => {
  const align = config.align ?? 'inline-start'

  return h.div(
    [
      h.DataAttribute('align', align),
      h.Class(
        cn(ADDON_CLASS_NAME, ADDON_ALIGN_CLASS_NAME[align], config.className),
      ),
    ],
    config.children,
  )
}

export const text = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.span([h.Class(cn(TEXT_CLASS_NAME, config.className))], config.children)

export type ButtonConfig<Message> = Omit<Button.ViewConfig<Message>, 'size'> &
  Readonly<{
    size?: ButtonSize
  }>

export const button = <Message>(
  config: ButtonConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    size = 'xs',
    variant = 'ghost',
    className: extraClassName,
    ...buttonConfig
  } = config

  return Button.view(
    {
      ...buttonConfig,
      variant,
      className: cn(
        BUTTON_CLASS_NAME,
        BUTTON_SIZE_CLASS_NAME[size],
        extraClassName,
      ),
    },
    h,
  )
}

export type ViewConfig<Message> = Input.ViewConfig<Message> &
  Readonly<{
    /** Content before the text: an icon, a `text` or `button` addon, a `Kbd`. */
    inlineStart?: Input.Slot
    /** Content after the text. */
    inlineEnd?: Input.Slot
    /** Styles the bordered group that holds the addons and the input. */
    groupClassName?: string
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    label,
    description,
    error,
    inlineStart,
    inlineEnd,
    className: fieldClassName,
    groupClassName,
    inputClassName,
    inputAttributes = [],
    ...foldkitConfig
  } = config

  const state = Input.fieldState({
    description,
    error,
    isInvalid: foldkitConfig.isInvalid,
    isDisabled: foldkitConfig.isDisabled,
  })

  return FoldkitInput.view(
    {
      ...foldkitConfig,
      hasDescription: state.hasDescription,
      isInvalid: state.isInvalid,
      toView: attributes =>
        Input.field(
          {
            id: foldkitConfig.id,
            slots: { label, description, error },
            state,
            attributes,
            className: fieldClassName,
            control: h.div(
              [
                h.Class(className({ className: groupClassName })),
                ...(state.isDisabled ? [h.DataAttribute('disabled', '')] : []),
              ],
              [
                Predicate.isNotUndefined(inlineStart)
                  ? addon({ align: 'inline-start', children: inlineStart }, h)
                  : h.empty,
                h.input([
                  ...attributes.input,
                  ...Input.describedBy(foldkitConfig.id, state, h),
                  h.Class(
                    Input.className({
                      className: cn(INPUT_CLASS_NAME, inputClassName),
                    }),
                  ),
                  ...inputAttributes,
                ]),
                Predicate.isNotUndefined(inlineEnd)
                  ? addon({ align: 'inline-end', children: inlineEnd }, h)
                  : h.empty,
              ],
            ),
          },
          h,
        ),
    },
    h,
  )
}
