import { Array, Predicate } from 'effect'
import type {
  Attribute,
  Html,
  HtmlBuilder,
  TextareaAttribute,
} from 'foldkit/html'

import { Input as FoldkitInput } from '@foldkit/ui'

import { cn } from './cn'
import * as Label from './label'

/**
 * Input: the shadcn Mira text field over Foldkit's `Input` helper, wrapped in
 * a field that carries the label, an optional description and an optional
 * error.
 *
 * `view` takes Foldkit's `ViewConfig` minus `toView` and `hasDescription`, plus
 * the slots `label` (required), `description` and `error`. It renders the label,
 * the `<input>` wired through Foldkit's bundle (`id`, `aria-describedby`,
 * `aria-invalid`, `data-disabled`, `data-readonly`, `data-invalid`), then the
 * description and the error. An `error` also marks the control invalid, and
 * `aria-describedby` then lists the description and the error; set
 * `isInvalid` alone for a field that is invalid without a message of its own.
 *
 *   Input.view(
 *     {
 *       id: 'contact-name',
 *       value: model.contactName,
 *       onInput: value => Message.UpdatedContactName({ value }),
 *       label: ['Contact name'],
 *       description: ['As it appears in WhatsApp.'],
 *     },
 *     h,
 *   )
 *
 * The field parts (`field`, `fieldState`, `describedBy`, the id helpers) are
 * exported because Textarea, Select and Input Group build the same field around
 * their own control. `className` styles a bare `<input>` the same way.
 */

export type Slot = ReadonlyArray<Html | string>

export type FieldSlots = Readonly<{
  label: Slot
  description?: Slot | undefined
  error?: Slot | undefined
}>

export type FieldState = Readonly<{
  hasDescription: boolean
  hasError: boolean
  isInvalid: boolean
  isDisabled: boolean
}>

const FIELD_CLASS_NAME = 'group/field grid w-full gap-2'

const FIELD_LABEL_CLASS_NAME =
  'w-fit group-data-disabled/field:pointer-events-none group-data-disabled/field:opacity-50 group-data-invalid/field:text-destructive'

const DESCRIPTION_CLASS_NAME =
  'text-left text-xs/relaxed leading-normal font-normal text-muted-foreground last:mt-0 nth-last-2:-mt-1 [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-primary'

const ERROR_CLASS_NAME = 'text-xs/relaxed font-normal text-destructive'

const INPUT_CLASS_NAME =
  'h-7 w-full min-w-0 rounded-md border border-input bg-input/20 px-2 py-0.5 text-sm transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-xs/relaxed file:font-medium file:text-foreground placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50 data-readonly:border-dashed data-readonly:bg-transparent data-invalid:border-destructive data-invalid:ring-2 data-invalid:ring-destructive/20 md:text-xs/relaxed dark:bg-input/30 dark:data-invalid:border-destructive/50 dark:data-invalid:ring-destructive/40'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(INPUT_CLASS_NAME, options.className)

export const descriptionId = FoldkitInput.descriptionId

/** The id of the error element, derived from the control's base id. */
export const errorId = (id: string): string => `${id}-error`

export const fieldState = (
  config: Readonly<{
    description?: Slot | undefined
    error?: Slot | undefined
    isInvalid?: boolean | undefined
    isDisabled?: boolean | undefined
  }>,
): FieldState => {
  const hasError = Predicate.isNotUndefined(config.error)

  return {
    hasDescription: Predicate.isNotUndefined(config.description),
    hasError,
    isInvalid: hasError || config.isInvalid === true,
    isDisabled: config.isDisabled === true,
  }
}

/**
 * Foldkit points `aria-describedby` at the description alone. When there is an
 * error the control must also reference it, so this returns the attribute that
 * lists both; spread it after Foldkit's bundle so it wins.
 */
export const describedBy = <Message>(
  id: string,
  state: FieldState,
  h: HtmlBuilder<Message>,
): ReadonlyArray<TextareaAttribute<Message>> =>
  state.hasError
    ? [
        h.AriaDescribedBy(
          Array.join(
            state.hasDescription
              ? [descriptionId(id), errorId(id)]
              : [errorId(id)],
            ' ',
          ),
        ),
      ]
    : []

export type FieldConfig<Message> = Readonly<{
  id: string
  slots: FieldSlots
  state: FieldState
  attributes: Readonly<{
    label: ReadonlyArray<Attribute<Message>>
    description: ReadonlyArray<Attribute<Message>>
  }>
  control: Html
  className?: string | undefined
}>

export const field = <Message>(
  config: FieldConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const { id, slots, state, attributes, control } = config
  const { label, description, error } = slots

  return h.div(
    [
      h.Class(cn(FIELD_CLASS_NAME, config.className)),
      ...(state.isDisabled ? [h.DataAttribute('disabled', '')] : []),
      ...(state.isInvalid ? [h.DataAttribute('invalid', '')] : []),
    ],
    [
      Label.view(
        {
          attributes: attributes.label,
          children: label,
          className: FIELD_LABEL_CLASS_NAME,
        },
        h,
      ),
      control,
      Predicate.isNotUndefined(description)
        ? h.p(
            [...attributes.description, h.Class(DESCRIPTION_CLASS_NAME)],
            description,
          )
        : h.empty,
      Predicate.isNotUndefined(error)
        ? h.div(
            [h.Id(errorId(id)), h.Role('alert'), h.Class(ERROR_CLASS_NAME)],
            error,
          )
        : h.empty,
    ],
  )
}

export type ViewConfig<Message> = Omit<
  FoldkitInput.ViewConfig<Message>,
  'toView' | 'hasDescription'
> &
  FieldSlots &
  Readonly<{
    /** Styles the field wrapper that holds the label, control and messages. */
    className?: string
    /** Styles the `<input>` itself. */
    inputClassName?: string
    /** Spread after Foldkit's bundle and the classes, so a later attribute wins. */
    inputAttributes?: ReadonlyArray<Attribute<Message>>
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
    inputClassName,
    inputAttributes = [],
    ...foldkitConfig
  } = config

  const state = fieldState({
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
        field(
          {
            id: foldkitConfig.id,
            slots: { label, description, error },
            state,
            attributes,
            className: fieldClassName,
            control: h.input([
              ...attributes.input,
              ...describedBy(foldkitConfig.id, state, h),
              h.Class(className({ className: inputClassName })),
              ...inputAttributes,
            ]),
          },
          h,
        ),
    },
    h,
  )
}
