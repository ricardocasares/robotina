import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { Select as FoldkitSelect } from '@foldkit/ui'

import { cn } from './cn'
import * as Icon from './icon'
import * as Input from './input'

/**
 * Select: the shadcn Mira native select over Foldkit's `Select` helper,
 * wrapped in the same field as `Input`: a required `label`, an optional
 * `description` and an optional `error` (which also marks the control
 * invalid and joins `aria-describedby`).
 *
 * It is the browser's own `<select>`, so the options list, keyboard handling
 * and mobile pickers are native; the control is only restyled
 * (`appearance-none`) and given a chevron. Pass `Select.option` elements as
 * `children`. The hooks are Foldkit's `data-disabled` and `data-invalid`;
 * `size` is `default` (h-7) or `sm` (h-6).
 *
 *   Select.view(
 *     {
 *       id: 'agent-model',
 *       value: model.modelName,
 *       onChange: value => Message.SelectedModel({ value }),
 *       label: ['Model'],
 *       children: [Select.option({ value: 'qwen3', children: ['Qwen3 0.6B'] }, h)],
 *     },
 *     h,
 *   )
 *
 * Mira sizes the wrapper `w-fit`; here it is `w-full` so a select lines up with
 * the inputs around it. Narrow it with `className`, which styles the field.
 */

export type Size = 'default' | 'sm'

const WRAPPER_CLASS_NAME =
  'group/native-select relative w-full has-data-disabled:opacity-50'

const SELECT_CLASS_NAME =
  'h-7 w-full min-w-0 appearance-none rounded-md border border-input bg-input/20 py-0.5 pr-6 pl-2 text-xs/relaxed transition-colors outline-none select-none selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-invalid:border-destructive data-invalid:ring-2 data-invalid:ring-destructive/20 data-[size=sm]:h-6 data-[size=sm]:text-[0.625rem] dark:bg-input/30 dark:hover:bg-input/50 dark:data-invalid:border-destructive/50 dark:data-invalid:ring-destructive/40'

const CHEVRON_CLASS_NAME =
  'pointer-events-none absolute top-1/2 right-1.5 size-3.5 -translate-y-1/2 text-muted-foreground select-none group-data-[size=sm]/native-select:size-3 group-data-[size=sm]/native-select:-translate-y-[calc(--spacing(1.25))]'

const OPTION_CLASS_NAME = 'bg-[Canvas] text-[CanvasText]'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

/** The classes of the `<select>` element; the size is read from its `data-size`. */
export const className = (options: ClassNameOptions = {}): string =>
  cn(SELECT_CLASS_NAME, options.className)

export const descriptionId = FoldkitSelect.descriptionId

export type OptionConfig = Readonly<{
  value: string
  children: ReadonlyArray<Html | string>
  isDisabled?: boolean
  className?: string
}>

export const option = <Message>(
  config: OptionConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.option(
    [
      h.Value(config.value),
      h.Class(cn(OPTION_CLASS_NAME, config.className)),
      ...(config.isDisabled === true ? [h.Disabled(true)] : []),
    ],
    config.children,
  )

export type ViewConfig<Message> = Omit<
  FoldkitSelect.ViewConfig<Message>,
  'toView' | 'hasDescription'
> &
  Input.FieldSlots &
  Readonly<{
    /** The `<option>` elements, usually built with `Select.option`. */
    children: ReadonlyArray<Html>
    size?: Size
    /** Styles the field wrapper that holds the label, control and messages. */
    className?: string
    /** Styles the `<select>` itself. */
    selectClassName?: string
    /** Spread after Foldkit's bundle and the classes, so a later attribute wins. */
    selectAttributes?: ReadonlyArray<Attribute<Message>>
  }>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const {
    label,
    description,
    error,
    children,
    size = 'default',
    className: fieldClassName,
    selectClassName,
    selectAttributes = [],
    ...foldkitConfig
  } = config

  const state = Input.fieldState({
    description,
    error,
    isInvalid: foldkitConfig.isInvalid,
    isDisabled: foldkitConfig.isDisabled,
  })

  return FoldkitSelect.view(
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
              [h.DataAttribute('size', size), h.Class(WRAPPER_CLASS_NAME)],
              [
                h.select(
                  [
                    ...attributes.select,
                    ...Input.describedBy(foldkitConfig.id, state, h),
                    h.DataAttribute('size', size),
                    h.Class(className({ className: selectClassName })),
                    ...selectAttributes,
                  ],
                  children,
                ),
                Icon.chevronDown(CHEVRON_CLASS_NAME),
              ],
            ),
          },
          h,
        ),
    },
    h,
  )
}
