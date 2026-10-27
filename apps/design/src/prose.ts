import { Match } from 'effect'
import { inertHtml as ih } from 'foldkit/html'

import type * as Markdown from '@foldkit/markdown'

/**
 * How a component page's markdown renders: the Mira text scale on the
 * semantic defaults. Islands (demos, sources) come from the page itself.
 */

const headingClassName = (level: number): string =>
  Match.value(level).pipe(
    Match.when(1, () => 'text-2xl font-semibold tracking-tight'),
    Match.when(
      2,
      () =>
        'mt-10 border-b border-border pb-1 text-lg font-semibold tracking-tight',
    ),
    Match.when(3, () => 'mt-6 text-base font-semibold'),
    Match.orElse(() => 'mt-4 text-sm font-semibold'),
  )

export const proseViews: Partial<Markdown.Views> = {
  Heading: ({ level }, content) =>
    Match.value(level).pipe(
      Match.when(1, () => ih.h1([ih.Class(headingClassName(1))], content)),
      Match.when(2, () => ih.h2([ih.Class(headingClassName(2))], content)),
      Match.when(3, () => ih.h3([ih.Class(headingClassName(3))], content)),
      Match.orElse(() => ih.h4([ih.Class(headingClassName(4))], content)),
    ),

  Paragraph: (_paragraph, content) =>
    ih.p([ih.Class('mt-3 text-sm/6 text-foreground/90 first:mt-0')], content),

  InlineCode: ({ value }) =>
    ih.code(
      [ih.Class('rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]')],
      [value],
    ),

  CodeBlock: ({ value }) =>
    ih.pre(
      [
        ih.Class(
          'my-4 overflow-x-auto rounded-lg bg-muted px-4 py-3 font-mono text-xs/relaxed',
        ),
      ],
      [ih.code([], [value])],
    ),

  Link: ({ url }, content) =>
    ih.a(
      [
        ih.Href(url),
        ih.Class(
          'font-medium underline underline-offset-4 hover:text-foreground',
        ),
      ],
      content,
    ),

  Image: ({ url, alt }) =>
    ih.img([ih.Src(url), ih.Alt(alt), ih.Class('my-4 rounded-lg')]),

  List: ({ isOrdered }, items) =>
    isOrdered
      ? ih.ol([ih.Class('my-3 ml-6 list-decimal text-sm/6 [&>li]:mt-1')], items)
      : ih.ul([ih.Class('my-3 ml-6 list-disc text-sm/6 [&>li]:mt-1')], items),

  Blockquote: (_blockquote, blocks) =>
    ih.blockquote(
      [
        ih.Class(
          'my-4 border-l-2 border-border pl-4 text-muted-foreground italic',
        ),
      ],
      blocks,
    ),

  ThematicBreak: () => ih.hr([ih.Class('my-8 border-border')]),

  Table: (_table, headerRow, bodyRows) =>
    ih.div(
      [ih.Class('my-4 overflow-x-auto rounded-lg ring-1 ring-foreground/10')],
      [
        ih.table(
          [ih.Class('w-full text-xs/relaxed')],
          [
            ih.thead([ih.Class('bg-muted/50')], [headerRow]),
            ih.tbody([], bodyRows),
          ],
        ),
      ],
    ),

  TableRow: (_row, cells) =>
    ih.tr([ih.Class('border-b border-border last:border-b-0')], cells),

  TableCell: (_cell, content, _alignment, isHeader) =>
    isHeader
      ? ih.th([ih.Class('px-3 py-2 text-left font-medium')], content)
      : ih.td([ih.Class('px-3 py-2 align-top text-muted-foreground')], content),
}
