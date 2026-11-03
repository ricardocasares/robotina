import type { Html, HtmlBuilder } from 'foldkit/html'

import { Icon } from '@robotina/ui'

/**
 * The Robotina mark: Lucide's robot (`Icon.bot`). One ink (`--brand`), so it
 * sits on any ground; the wordmark beside it is plain type.
 */
export const mark = (className: string): Html => Icon.bot(className)

export const wordmark = <Message>(h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Class('flex items-center gap-2')],
    [
      mark('size-5 text-brand'),
      h.span(
        [h.Class('text-sm font-semibold tracking-tight text-foreground')],
        ['Robotina'],
      ),
      h.span(
        [h.Class('hidden text-xs/relaxed text-muted-foreground sm:inline')],
        ['Design'],
      ),
    ],
  )
