import type { Html, HtmlBuilder } from 'foldkit/html'

import { Disclosure as FoldkitDisclosure } from '@foldkit/ui'

import { cn } from './cn'
import * as Icon from './icon'

/**
 * Disclosure: the shadcn Mira accordion item over Foldkit's controlled
 * `Disclosure` helper.
 *
 * Renders the trigger (label and chevron) and the collapsible panel, wired
 * through Foldkit's attribute bundles (`aria-expanded`, `aria-controls`,
 * `data-open`, `data-disabled`). The panel stays mounted and animates its
 * height through `attributes.animatePanel`. The parent keeps `isOpen` in its
 * Model and handles the `onToggle` Message. Stack several inside `accordion`
 * to get the bordered, divided list:
 *
 *   Disclosure.view({ id: 'faq-link', isOpen, onToggle, label: ['How do I link a device?'], children: ['Open Linked devices.'] }, h)
 */

export { buttonId } from '@foldkit/ui/disclosure'

const ROOT_CLASS_NAME = 'data-open:bg-muted/50'

const ACCORDION_CLASS_NAME =
  'flex w-full flex-col overflow-hidden rounded-md border *:not-last:border-b'

const TRIGGER_CLASS_NAME =
  'group/disclosure-trigger relative flex flex-1 items-start justify-between gap-6 border border-transparent p-2 text-left text-xs/relaxed font-medium transition-all outline-none hover:underline focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 data-disabled:pointer-events-none data-disabled:opacity-50'

const CLOSED_ICON_CLASS_NAME =
  'pointer-events-none ml-auto size-4 shrink-0 text-muted-foreground group-data-open/disclosure-trigger:hidden'

const OPEN_ICON_CLASS_NAME =
  'pointer-events-none ml-auto hidden size-4 shrink-0 text-muted-foreground group-data-open/disclosure-trigger:inline'

const PANEL_CLASS_NAME = 'overflow-hidden px-2 text-xs/relaxed'

const CONTENT_CLASS_NAME =
  'pt-0 pb-4 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4'

export type ViewConfig<Message> = Omit<
  FoldkitDisclosure.ViewConfig<Message>,
  'toView'
> &
  Readonly<{
    label: ReadonlyArray<Html | string>
    children: ReadonlyArray<Html | string>
    className?: string
  }>

export type AccordionConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  className?: string
}>

export const view = <Message>(
  config: ViewConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const { label, children, className, ...foldkitConfig } = config

  return FoldkitDisclosure.view(
    {
      ...foldkitConfig,
      toView: attributes =>
        h.div(
          [
            h.DataAttribute('slot', 'disclosure'),
            ...(foldkitConfig.isOpen ? [h.DataAttribute('open', '')] : []),
            h.Class(cn(ROOT_CLASS_NAME, className)),
          ],
          [
            h.div(
              [h.Class('flex')],
              [
                h.button(
                  [...attributes.button, h.Class(TRIGGER_CLASS_NAME)],
                  [
                    ...label,
                    Icon.chevronDown(CLOSED_ICON_CLASS_NAME),
                    Icon.chevronUp(OPEN_ICON_CLASS_NAME),
                  ],
                ),
              ],
            ),
            attributes.animatePanel(
              h.div(
                [...attributes.panel, h.Class(PANEL_CLASS_NAME)],
                [h.div([h.Class(CONTENT_CLASS_NAME)], children)],
              ),
            ),
          ],
        ),
    },
    h,
  )
}

/** A bordered stack of disclosures, divided by a hairline. */
export const accordion = <Message>(
  config: AccordionConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.DataAttribute('slot', 'accordion'),
      h.Class(cn(ACCORDION_CLASS_NAME, config.className)),
    ],
    config.children,
  )
