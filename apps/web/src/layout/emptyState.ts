import { Array } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Button, Empty } from '@robotina/ui'

/**
 * The app's empty state: an icon, a title and the actions that leave it, with
 * no description (the title says what is missing). Every screen that has
 * nothing to show builds it here, so two of them never differ in structure or
 * in the size of their actions: `link` draws a link as a button of
 * `Empty.ACTION_SIZE`. A state that needs another media or title (the link
 * page, the other-tab notice) composes `Empty` itself.
 *
 *   EmptyState.view({ icon: Icon.tags(''), title: 'No classifiers yet' }, h)
 */

export type Config = Readonly<{
  icon: Html
  title: string
  actions?: ReadonlyArray<Html>
  className?: string
}>

export type LinkConfig = Readonly<{
  href: string
  label: string
  icon?: Html
  variant?: Button.Variant
}>

/** A link drawn as a button, the size of every empty-state action. */
export const link = <Message>(
  config: LinkConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.a(
    [
      h.Href(config.href),
      h.Class(
        Button.className({
          variant: config.variant ?? 'default',
          size: Empty.ACTION_SIZE,
        }),
      ),
    ],
    Array.append(Array.fromNullishOr(config.icon), config.label),
  )

export const view = <Message>(config: Config, h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      ...(config.className === undefined
        ? {}
        : { className: config.className }),
      children: [
        Empty.header(
          {
            children: [
              Empty.media({ variant: 'icon', children: [config.icon] }, h),
              Empty.title({ children: [config.title] }, h),
            ],
          },
          h,
        ),
        Array.match(config.actions ?? [], {
          onEmpty: () => h.empty,
          onNonEmpty: children => Empty.content({ children }, h),
        }),
      ],
    },
    h,
  )
