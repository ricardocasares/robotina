import { Option } from 'effect'
import { Submodel } from 'foldkit'

import { FileDrop as FoldkitFileDrop } from '@foldkit/ui'
import type { ViewInputs as FoldkitViewInputs } from '@foldkit/ui/fileDrop'

import { cn } from './cn'
import * as Icon from './icon'

/**
 * FileDrop: the Mira drop zone over Foldkit's `FileDrop` Submodel.
 *
 * The Model, Messages, `init`, `update` and the `ReceivedFiles` /
 * `RejectedNonFiles` OutMessages are Foldkit's own; this module replaces the
 * view. It renders the zone as a `<label>` around the visually hidden file
 * input, so a click anywhere opens the picker and the keyboard reaches the
 * input. The dashed border follows Empty; `data-drag-over` swaps it for the
 * ring colour and an accent wash, and `data-disabled` dims the zone:
 *
 *   h.submodel({
 *     slotId: model.fileDrop.id,
 *     model: model.fileDrop,
 *     view: FileDrop.view,
 *     viewInputs: { title: 'Drop photos', hint: 'PNG or JPG', multiple: true },
 *     toParentMessage: message => GotFileDropMessage({ message }),
 *   })
 *
 * Fold `FileDrop.update` with `Update.foldChild` and keep the files from
 * `ReceivedFiles` in your own Model.
 */

export {
  Model,
  Message,
  OutMessage,
  init,
  update,
  type FileDropAttributes,
  type InitConfig,
} from '@foldkit/ui/fileDrop'

const ROOT_CLASS_NAME =
  'flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-input/20 p-6 text-center text-xs/relaxed text-muted-foreground transition-colors select-none has-focus-visible:border-ring has-focus-visible:ring-2 has-focus-visible:ring-ring/30 data-drag-over:border-ring data-drag-over:bg-accent data-disabled:cursor-not-allowed data-disabled:opacity-50 dark:bg-input/30 dark:data-drag-over:bg-accent'

const ICON_CLASS_NAME =
  "mb-2 flex size-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

const TITLE_CLASS_NAME = 'text-sm font-medium tracking-tight text-foreground'

const HINT_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

/** The zone look, for a drop target that is not a label. */
export const className = (options: ClassNameOptions = {}): string =>
  cn(ROOT_CLASS_NAME, options.className)

export type ViewInputs = Omit<FoldkitViewInputs, 'toView'> &
  Readonly<{
    /** The first line, in the title style. */
    title: string
    /** A second line under the title: accepted types, a size limit. */
    hint?: string
    className?: string
  }>

export const view = Submodel.defineView<
  FoldkitFileDrop.Model,
  FoldkitFileDrop.Message,
  ViewInputs
>((model, inputs, h) => {
  const { title, hint, className: extraClassName, ...foldkitInputs } = inputs

  return FoldkitFileDrop.view(
    model,
    {
      ...foldkitInputs,
      toView: attributes =>
        h.label(
          [
            ...attributes.root,
            h.DataAttribute('slot', 'file-drop'),
            h.Class(className({ className: extraClassName })),
          ],
          [
            h.div([h.Class(ICON_CLASS_NAME)], [Icon.upload('')]),
            h.div([h.Class(TITLE_CLASS_NAME)], [title]),
            Option.match(Option.fromNullishOr(hint), {
              onNone: () => h.empty,
              onSome: hintText => h.p([h.Class(HINT_CLASS_NAME)], [hintText]),
            }),
            h.input(attributes.input),
          ],
        ),
    },
    h,
  )
})
