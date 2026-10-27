import { Submodel } from 'foldkit'
import type { Html } from 'foldkit/html'

import { Animation as FoldkitAnimation } from '@foldkit/ui'
import type { ViewInputs as FoldkitViewInputs } from '@foldkit/ui/animation'

import { cn } from './cn'

/**
 * Animation: the Mira enter and leave recipe over Foldkit's `Animation`
 * Submodel.
 *
 * The Model, Messages, `init`, `update`, `show`, `hide`, `toggle` and
 * `defaultLeaveCommand` are Foldkit's own; this module replaces the view. It
 * renders Foldkit's wrapper with the transition Mira gives every floating
 * panel, so custom motion looks like the menu and the dialog:
 *
 *   transition duration-100 ease-out data-closed:opacity-0 data-closed:scale-95
 *
 * `data-closed` is present while a panel waits to enter and while it leaves;
 * `data-enter`, `data-leave` and `data-transition` mark the phases. Pass
 * `animateSize: true` to collapse the height too, the way Disclosure does.
 * Fold `Animation.show`, `hide` or `toggle` with `Update.foldChildStep`, and
 * return `Animation.defaultLeaveCommand` when the fold reports
 * `StartedLeaveAnimating`. The content is a `toContent` callback.
 */

export {
  Model,
  Message,
  OutMessage,
  TransitionState,
  WaitForAnimationSettled,
  WaitForPaint,
  init,
  update,
  show,
  hide,
  toggle,
  defaultLeaveCommand,
  type Hid,
  type InitConfig,
  type Showed,
} from '@foldkit/ui/animation'

const TRANSITION_CLASS_NAME =
  'transition duration-100 ease-out data-closed:opacity-0 data-closed:scale-95'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

/** The transition recipe, for a panel that animates without this view. */
export const className = (options: ClassNameOptions = {}): string =>
  cn(TRANSITION_CLASS_NAME, options.className)

export type ViewInputs = Omit<FoldkitViewInputs, 'content'> &
  Readonly<{
    /** Builds the animated content. A function, not an `Html` value, so a
     *  handler inside it dispatches through the parent: `h.submodel` rejects
     *  a function nested inside a pre-built `Html`. */
    toContent: () => Html
  }>

export const view = Submodel.defineView<
  FoldkitAnimation.Model,
  FoldkitAnimation.Message,
  ViewInputs
>((model, inputs, h) => {
  const { toContent, className: extraClassName, ...foldkitInputs } = inputs

  return FoldkitAnimation.view(
    model,
    {
      ...foldkitInputs,
      content: toContent(),
      className: className({ className: extraClassName }),
    },
    h,
  )
})
