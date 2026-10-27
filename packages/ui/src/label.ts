import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Label: the shadcn Mira label, a caption for a form control.
 *
 * Foldkit UI has no label of its own: its Input, Textarea and Select helpers
 * hand you the `for` attribute and leave the element to you. `view` is that
 * element, and `Input`, `Textarea` and `Select` render it for their `label`
 * slot. Pass Foldkit's `attributes.label` bundle (or `h.For(id)`) through
 * `attributes`:
 *
 *   Label.view({ attributes: [h.For('pairing-code')], children: ['Pairing code'] }, h)
 *
 * The label dims through the `data-disabled` hook rather than the native
 * `:disabled` state: an ancestor with `group` and `data-disabled` dims it
 * (`group-data-disabled:`), and so does a control that precedes it as a
 * `peer` and carries `data-disabled` (`peer-data-disabled:`).
 */

const BASE_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none group-data-disabled:pointer-events-none group-data-disabled:opacity-50 peer-data-disabled:cursor-not-allowed peer-data-disabled:opacity-50'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

export const className = (options: ClassNameOptions = {}): string =>
  cn(BASE_CLASS_NAME, options.className)

export type ViewConfig<Message> = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
  /** Spread after the classes, so a later attribute wins. */
  attributes?: ReadonlyArray<Attribute<Message>>
}>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const { children, className: extraClassName, attributes = [] } = config

  return h.label(
    [h.Class(className({ className: extraClassName })), ...attributes],
    children,
  )
}
