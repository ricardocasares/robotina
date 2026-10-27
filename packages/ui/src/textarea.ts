import type { Html, HtmlBuilder, TextareaAttribute } from 'foldkit/html'

import { Textarea as FoldkitTextarea } from '@foldkit/ui'

import { cn } from './cn'
import * as Input from './input'

/**
 * Textarea: the shadcn Mira multi-line field over Foldkit's `Textarea` helper,
 * wrapped in the same field as `Input`: a required `label`, an optional
 * `description` and an optional `error` (which also marks the control
 * invalid and joins `aria-describedby`).
 *
 * The control grows with its content (`field-sizing-content`) from a `min-h-16`
 * floor and never shows a resize handle. It carries Foldkit's hooks
 * `data-disabled`, `data-readonly` and `data-invalid`.
 *
 *   Textarea.view(
 *     {
 *       id: 'status-note',
 *       value: model.note,
 *       onInput: value => Message.UpdatedNote({ value }),
 *       label: ['Note to self'],
 *     },
 *     h,
 *   )
 */

const TEXTAREA_CLASS_NAME =
  'flex field-sizing-content min-h-16 w-full resize-none rounded-md border border-input bg-input/20 px-2 py-2 text-sm transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-readonly:border-dashed data-readonly:bg-transparent data-invalid:border-destructive data-invalid:ring-2 data-invalid:ring-destructive/20 md:text-xs/relaxed dark:bg-input/30 dark:data-invalid:border-destructive/50 dark:data-invalid:ring-destructive/40'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(TEXTAREA_CLASS_NAME, options.className)

export const descriptionId = FoldkitTextarea.descriptionId

export type ViewConfig<Message> = Omit<
  FoldkitTextarea.ViewConfig<Message>,
  'toView' | 'hasDescription'
> &
  Input.FieldSlots &
  Readonly<{
    /** Styles the field wrapper that holds the label, control and messages. */
    className?: string
    /** Styles the `<textarea>` itself. */
    textareaClassName?: string
    /** Spread after Foldkit's bundle and the classes, so a later attribute wins. */
    textareaAttributes?: ReadonlyArray<TextareaAttribute<Message>>
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    label,
    description,
    error,
    className: fieldClassName,
    textareaClassName,
    textareaAttributes = [],
    ...foldkitConfig
  } = config

  const state = Input.fieldState({
    description,
    error,
    isInvalid: foldkitConfig.isInvalid,
    isDisabled: foldkitConfig.isDisabled,
  })

  return FoldkitTextarea.view(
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
            control: h.textarea([
              ...attributes.textarea,
              ...Input.describedBy(foldkitConfig.id, state, h),
              h.Class(className({ className: textareaClassName })),
              ...textareaAttributes,
            ]),
          },
          h,
        ),
    },
    h,
  )
}
