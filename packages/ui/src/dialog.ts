import { Submodel } from 'foldkit'
import type { ChildAttribute, Html, HtmlBuilder } from 'foldkit/html'

import { Dialog as FoldkitDialog } from '@foldkit/ui'
import type { ViewInputs as FoldkitViewInputs } from '@foldkit/ui/dialog'

import * as Button from './button'
import { cn } from './cn'
import * as Icon from './icon'

/**
 * Dialog: the shadcn Mira dialog and sheet over Foldkit's `Dialog` Submodel.
 *
 * The Model, Messages, `init` and the update helpers are Foldkit's own; this
 * module replaces the view. Foldkit renders a native `<dialog>`; the view
 * adds the backdrop and the panel, styled for the `dialog` variant (a centred
 * panel) or the `sheet` variant (a panel pinned to a `side`), and a close
 * button unless `showCloseButton` is false. Pass `isAnimated: true` to `init`
 * and the backdrop fades while the panel fades and scales (or slides) through
 * Foldkit's `data-closed` lifecycle.
 *
 * `toContent` receives Foldkit's attribute bundles for the title, the
 * description, the initial focus and the close control, which the parts below
 * spread onto their elements:
 *
 *   h.submodel({ slotId: model.dialog.id, model: model.dialog, view: Dialog.view, toParentMessage,
 *     viewInputs: { toContent: ({ title }) => [Dialog.title({ attributes: title, children: ['Delete conversation?'] }, h)] } })
 */

export {
  Model,
  Message,
  OutMessage,
  init,
  boot,
  update,
  open,
  close,
  titleId,
  descriptionId,
  ShowDialog,
  AcquireResources,
  CloseDialog,
  ReleaseDialogResources,
  type InitConfig,
} from '@foldkit/ui/dialog'

export type Variant = 'dialog' | 'sheet'

export type Side = 'top' | 'right' | 'bottom' | 'left'

const BACKDROP_CLASS_NAME =
  'fixed inset-0 isolate z-50 bg-black/80 transition duration-100 ease-out supports-backdrop-filter:backdrop-blur-xs data-closed:opacity-0'

const PANEL_CLASS_NAME: Record<Variant, string> = {
  dialog:
    'fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-xs/relaxed text-popover-foreground ring-1 ring-foreground/10 outline-none transition duration-100 ease-out sm:max-w-sm data-closed:scale-95 data-closed:opacity-0',
  sheet:
    'fixed z-50 flex flex-col bg-popover bg-clip-padding text-xs/relaxed text-popover-foreground shadow-lg transition duration-200 ease-in-out data-closed:opacity-0',
}

const SIDE_CLASS_NAME: Record<Side, string> = {
  top: 'inset-x-0 top-0 h-auto border-b data-closed:-translate-y-10',
  right:
    'inset-y-0 right-0 h-full w-3/4 border-l sm:max-w-sm data-closed:translate-x-10',
  bottom: 'inset-x-0 bottom-0 h-auto border-t data-closed:translate-y-10',
  left: 'inset-y-0 left-0 h-full w-3/4 border-r sm:max-w-sm data-closed:-translate-x-10',
}

const CLOSE_BUTTON_POSITION_CLASS_NAME: Record<Variant, string> = {
  dialog: 'absolute top-2 right-2',
  sheet: 'absolute top-4 right-4',
}

const HEADER_CLASS_NAME = 'flex flex-col gap-1'

const FOOTER_CLASS_NAME =
  'flex flex-col-reverse gap-2 sm:flex-row sm:justify-end'

const SHEET_HEADER_CLASS_NAME = 'flex flex-col gap-1.5 p-6'

const SHEET_FOOTER_CLASS_NAME = 'mt-auto flex flex-col gap-2 p-6'

const TITLE_CLASS_NAME = 'text-sm font-medium'

const DESCRIPTION_CLASS_NAME =
  'text-xs/relaxed text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground'

/** The attribute bundles `toContent` spreads onto the panel's own elements. */
export type Content = Readonly<{
  title: ReadonlyArray<ChildAttribute>
  description: ReadonlyArray<ChildAttribute>
  initialFocus: ReadonlyArray<ChildAttribute>
  closeButton: ReadonlyArray<ChildAttribute>
}>

export type ViewInputs = Omit<FoldkitViewInputs, 'toView'> &
  Readonly<{
    toContent: (content: Content) => ReadonlyArray<Html | string>
    variant?: Variant
    side?: Side
    showCloseButton?: boolean
    backdropClassName?: string
    className?: string
  }>

export const view = Submodel.defineView<
  FoldkitDialog.Model,
  FoldkitDialog.Message,
  ViewInputs
>((model, inputs, h) => {
  const {
    toContent,
    variant = 'dialog',
    side = 'right',
    showCloseButton = true,
    backdropClassName,
    className,
    ...foldkitInputs
  } = inputs

  return FoldkitDialog.view(
    model,
    {
      ...foldkitInputs,
      toView: ({
        dialog,
        backdrop,
        panel,
        title,
        description,
        initialFocus,
        closeButton,
        isVisible,
      }) =>
        h.dialog(
          [...dialog, h.DataAttribute('slot', 'dialog')],
          isVisible
            ? [
                h.div([
                  ...backdrop,
                  h.DataAttribute('slot', 'dialog-overlay'),
                  h.Class(cn(BACKDROP_CLASS_NAME, backdropClassName)),
                ]),
                h.div(
                  [
                    ...panel,
                    h.DataAttribute('slot', 'dialog-content'),
                    h.DataAttribute('variant', variant),
                    ...(variant === 'sheet'
                      ? [h.DataAttribute('side', side)]
                      : []),
                    h.Class(
                      cn(
                        PANEL_CLASS_NAME[variant],
                        variant === 'sheet' && SIDE_CLASS_NAME[side],
                        className,
                      ),
                    ),
                  ],
                  [
                    ...toContent({
                      title,
                      description,
                      initialFocus,
                      closeButton,
                    }),
                    showCloseButton
                      ? h.button(
                          [
                            ...closeButton,
                            h.DataAttribute('slot', 'dialog-close'),
                            h.Class(
                              Button.className({
                                variant: 'ghost',
                                size: 'icon-sm',
                                className:
                                  CLOSE_BUTTON_POSITION_CLASS_NAME[variant],
                              }),
                            ),
                          ],
                          [Icon.x(''), h.span([h.Class('sr-only')], ['Close'])],
                        )
                      : h.empty,
                  ],
                ),
              ]
            : [],
        ),
    },
    h,
  )
})

export type PartConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export type BundlePartConfig = PartConfig &
  Readonly<{ attributes: ReadonlyArray<ChildAttribute> }>

export const header = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'dialog-header'),
      h.Class(cn(HEADER_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const footer = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'dialog-footer'),
      h.Class(cn(FOOTER_CLASS_NAME, config.className)),
    ],
    config.children,
  )

/** The header of a `sheet`, padded because the sheet panel is not. */
export const sheetHeader = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'sheet-header'),
      h.Class(cn(SHEET_HEADER_CLASS_NAME, config.className)),
    ],
    config.children,
  )

/** The footer of a `sheet`, pushed to the bottom edge. */
export const sheetFooter = <Message>(
  config: PartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'sheet-footer'),
      h.Class(cn(SHEET_FOOTER_CLASS_NAME, config.className)),
    ],
    config.children,
  )

/** The accessible name: spread Foldkit's `title` bundle so `aria-labelledby`
 *  points at it. */
export const title = <Message>(
  config: BundlePartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.h2(
    [
      ...config.attributes,
      h.DataAttribute('slot', 'dialog-title'),
      h.Class(cn(TITLE_CLASS_NAME, config.className)),
    ],
    config.children,
  )

/** The description: spread Foldkit's `description` bundle and set
 *  `hasDescription: true` so `aria-describedby` points at it. */
export const description = <Message>(
  config: BundlePartConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [
      ...config.attributes,
      h.DataAttribute('slot', 'dialog-description'),
      h.Class(cn(DESCRIPTION_CLASS_NAME, config.className)),
    ],
    config.children,
  )

/** A button that closes the dialog without a Message of your own: spread
 *  Foldkit's `closeButton` bundle onto it. */
export const closeButton = <Message>(
  config: BundlePartConfig &
    Readonly<{ variant?: Button.Variant; size?: Button.Size }>,
  h: HtmlBuilder<Message>,
): Html =>
  h.button(
    [
      ...config.attributes,
      h.DataAttribute('slot', 'dialog-close'),
      h.Class(
        Button.className({
          variant: config.variant ?? 'outline',
          size: config.size,
          className: config.className,
        }),
      ),
    ],
    config.children,
  )
