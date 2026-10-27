import { Match, Predicate, type Schema } from 'effect'
import { Submodel } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Toast as FoldkitToast } from '@foldkit/ui'
import type { Variant } from '@foldkit/ui/toast'

import * as Button from './button'
import { cn } from './cn'
import * as Icon from './icon'

/**
 * Toast: the shadcn Mira toast stack over Foldkit's `Toast` Submodel.
 *
 * `make` binds Foldkit's `Toast.make` to your payload Schema and replaces the
 * view. The Model, Messages, `init`, `update`, `show`, `dismiss`,
 * `dismissAll` and `subscriptions` are Foldkit's own; fold them with
 * `Update.foldChild` as its docs show. The view takes `entryToContent`, which
 * maps an entry to a title, an optional description and an optional action,
 * and draws the Mira surface around it: a variant icon, the text, the action
 * and a ghost close button. Every `Variant` keeps Foldkit's role (`status` for
 * Info and Success, `alert` for Warning and Error).
 *
 * The entry wrapper styles Foldkit's lifecycle hooks (`data-closed` fades and
 * lifts the entry in and out; `data-swipe` keeps a drag from lagging behind
 * the pointer). The container is `position: fixed`, so the stack sits in a
 * corner of the viewport.
 *
 *   const Toast = ToastKit.make(Payload)
 *   h.submodel({ slotId, model, view: Toast.view, viewInputs: { position, entryToContent }, toParentMessage })
 */

export {
  DEFAULT_SWIPE_DIRECTION,
  DEFAULT_SWIPE_THRESHOLD,
  Position,
  SWIPE_SETTLE_DURATION,
  SwipeDirection,
  Variant,
  WaitBeforeDismissal,
  WaitForSwipeSettled,
  test,
  type InitConfig,
  type ShowInput,
  type SwipeToDismissConfig,
} from '@foldkit/ui/toast'

export type EntryContent = Readonly<{
  title: ReadonlyArray<Html | string>
  description?: ReadonlyArray<Html | string>
  action?: Html
}>

const ENTRY_CLASS_NAME =
  'group/toast w-80 rounded-lg bg-popover p-3 text-xs/relaxed text-popover-foreground shadow-md ring-1 ring-foreground/10 transition duration-100 ease-out data-closed:translate-y-2 data-closed:opacity-0 motion-safe:data-[swipe=end]:duration-[240ms] motion-safe:data-[swipe=end]:ease-in motion-safe:data-[swipe=move]:transition-none motion-safe:data-[swipe=settling]:duration-150'

const LAYOUT_CLASS_NAME = 'flex items-start gap-2'

const ICON_CLASS_NAME =
  'mt-0.5 size-4 shrink-0 group-data-[variant=Error]/toast:text-destructive group-data-[variant=Info]/toast:text-muted-foreground group-data-[variant=Success]/toast:text-brand group-data-[variant=Warning]/toast:text-foreground'

const BODY_CLASS_NAME = 'grid min-w-0 flex-1 gap-0.5'

const TITLE_CLASS_NAME = 'font-medium'

const DESCRIPTION_CLASS_NAME = 'text-muted-foreground'

const ACTIONS_CLASS_NAME = 'mt-2 flex items-center gap-2'

const CLOSE_LABEL = 'Dismiss notification'

const SWIPE_IGNORE_ATTRIBUTE = 'toast-swipe-ignore'

const variantIcon = (variant: Variant): Html =>
  Match.value(variant).pipe(
    Match.withReturnType<Html>(),
    Match.when('Info', () => Icon.info(ICON_CLASS_NAME)),
    Match.when('Success', () => Icon.circleCheck(ICON_CLASS_NAME)),
    Match.when('Warning', () => Icon.triangleAlert(ICON_CLASS_NAME)),
    Match.when('Error', () => Icon.x(ICON_CLASS_NAME)),
    Match.exhaustive,
  )

/**
 * The action button of a toast: an extra-small outline `Button`. Build it with
 * the builder of the view that calls `Toast.view`, so its Message reaches your
 * update, and return it as `EntryContent.action`.
 */
export const action = <Message>(
  config: Button.ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => Button.view({ variant: 'outline', size: 'xs', ...config }, h)

export const make = <A, I>(payloadSchema: Schema.Codec<A, I>) => {
  const toast = FoldkitToast.make(payloadSchema)

  type Entry = typeof toast.Entry.Type
  type Model = typeof toast.Model.Type
  type Message = typeof toast.Message.Type

  type ViewInputs = Omit<Parameters<typeof toast.view>[1], 'entryToView'> &
    Readonly<{ entryToContent: (entry: Entry) => EntryContent }>

  const view = Submodel.defineView<Model, Message, ViewInputs>(
    (model, inputs, h) => {
      const { entryToContent, entryClassName, ...foldkitInputs } = inputs

      return toast.view(
        model,
        {
          ...foldkitInputs,
          entryClassName: cn(ENTRY_CLASS_NAME, entryClassName),
          entryToView: entry => {
            const content = entryToContent(entry)

            return h.div(
              [h.Class(LAYOUT_CLASS_NAME)],
              [
                variantIcon(entry.variant),
                h.div(
                  [h.Class(BODY_CLASS_NAME)],
                  [
                    h.div(
                      [h.Class(TITLE_CLASS_NAME)],
                      [
                        h.span(
                          [h.DataAttribute(SWIPE_IGNORE_ATTRIBUTE, '')],
                          content.title,
                        ),
                      ],
                    ),
                    Predicate.isUndefined(content.description)
                      ? h.empty
                      : h.div(
                          [h.Class(DESCRIPTION_CLASS_NAME)],
                          [
                            h.span(
                              [h.DataAttribute(SWIPE_IGNORE_ATTRIBUTE, '')],
                              content.description,
                            ),
                          ],
                        ),
                    Predicate.isUndefined(content.action)
                      ? h.empty
                      : h.div([h.Class(ACTIONS_CLASS_NAME)], [content.action]),
                  ],
                ),
                Button.view(
                  {
                    onClick: toast.Message.Dismissed({ entryId: entry.id }),
                    variant: 'ghost',
                    size: 'icon-xs',
                    children: [Icon.x('')],
                    attributes: [h.AriaLabel(CLOSE_LABEL)],
                  },
                  h,
                ),
              ],
            )
          },
        },
        h,
      )
    },
  )

  return { ...toast, view } as const
}
