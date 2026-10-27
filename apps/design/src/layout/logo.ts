import type { Html, HtmlBuilder } from 'foldkit/html'

/**
 * The Robotina mark: a dollop of wasabi, drawn as a soft three-tier swirl
 * that tapers to a curl at the top. One ink (`--brand`), so it sits on any
 * ground; the wordmark beside it is plain type.
 */
export const mark = <Message>(
  className: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.svg(
    [
      h.AriaHidden(true),
      h.Class(className),
      h.Xmlns('http://www.w3.org/2000/svg'),
      h.ViewBox('0 0 32 32'),
      h.Fill('currentColor'),
    ],
    [
      h.path([
        h.D(
          'M16 2.5c1.7 0 2.9 1.3 2.7 2.9-.1.6-.5 1.1-1 1.4 2.9.6 5.1 2.6 5.6 5.4.2 1.1 0 2.1-.5 3 3.4.9 5.7 3.6 5.7 7 0 4.6-4.4 7.3-12.5 7.3S3.5 26.8 3.5 22.2c0-3.4 2.3-6.1 5.7-7-.5-.9-.7-1.9-.5-3 .5-2.8 2.7-4.8 5.6-5.4-.5-.3-.9-.8-1-1.4-.2-1.6 1-2.9 2.7-2.9Z',
        ),
      ]),
    ],
  )

export const wordmark = <Message>(h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Class('flex items-center gap-2')],
    [
      mark('size-5 text-brand', h),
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
