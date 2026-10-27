import { Predicate } from 'effect'
import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { cn } from './cn'

/**
 * Table: the shadcn Mira table, a presentational set of parts.
 *
 * `view` renders the scroll container, the `<table>`, an optional caption and
 * the `<thead>`, `<tbody>` and `<tfoot>` sections from rows you build with
 * `row`, `head` and `cell`. A row carries `data-selected` when `isSelected`
 * is set; Foldkit has no table component, so the consumer owns the selection:
 *
 *   Table.view({
 *     head: [Table.row({ children: headCells }, h)],
 *     body: contacts.map(contact =>
 *       Table.row({ key: contact.id, isSelected, children: cells }, h)),
 *   }, h)
 */

const CONTAINER_CLASS_NAME = 'relative w-full overflow-x-auto'

const TABLE_CLASS_NAME = 'w-full caption-bottom text-xs/relaxed'

const HEADER_CLASS_NAME = '[&_tr]:border-b'

const BODY_CLASS_NAME = '[&_tr:last-child]:border-0'

const FOOTER_CLASS_NAME =
  'border-t bg-muted/50 font-medium [&>tr]:last:border-b-0'

const ROW_CLASS_NAME =
  'border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-selected:bg-muted'

const HEAD_CLASS_NAME =
  'h-7 px-2 text-left align-middle font-medium whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0'

const CELL_CLASS_NAME =
  'p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0'

const CAPTION_CLASS_NAME = 'mt-4 text-xs text-muted-foreground'

export type ViewConfig = Readonly<{
  /** Rows for the `<thead>`, usually one `row` of `head` cells. */
  head: ReadonlyArray<Html>
  /** Rows for the `<tbody>`. */
  body: ReadonlyArray<Html>
  /** Rows for the `<tfoot>`: totals, pagination. Omitted when absent. */
  footer?: ReadonlyArray<Html>
  /** Rendered below the table and announced as its accessible name. */
  caption?: ReadonlyArray<Html | string>
  /** Merged onto the `<table>`. */
  className?: string
  /** Merged onto the scroll container around the `<table>`. */
  containerClassName?: string
}>

export const view = <Message>(
  config: ViewConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(cn(CONTAINER_CLASS_NAME, config.containerClassName))],
    [
      h.table(
        [h.Class(cn(TABLE_CLASS_NAME, config.className))],
        [
          Predicate.isUndefined(config.caption)
            ? h.empty
            : h.caption([h.Class(CAPTION_CLASS_NAME)], config.caption),
          h.thead([h.Class(HEADER_CLASS_NAME)], config.head),
          h.tbody([h.Class(BODY_CLASS_NAME)], config.body),
          Predicate.isUndefined(config.footer)
            ? h.empty
            : h.tfoot([h.Class(FOOTER_CLASS_NAME)], config.footer),
        ],
      ),
    ],
  )

export type RowConfig<Message> = Readonly<{
  children: ReadonlyArray<Html>
  /** Keys the row when you map a list of them: use a stable id, never the index. */
  key?: string
  /** Sets `data-selected`, which paints the row with `bg-muted`. */
  isSelected?: boolean
  className?: string
  /** Spread after the classes, so a handler or id the consumer adds wins. */
  attributes?: ReadonlyArray<Attribute<Message>>
}>

export const row = <Message>(
  config: RowConfig<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const attributes = [
    ...(config.isSelected === true ? [h.DataAttribute('selected', '')] : []),
    h.Class(cn(ROW_CLASS_NAME, config.className)),
    ...(config.attributes ?? []),
  ]

  return Predicate.isUndefined(config.key)
    ? h.tr(attributes, config.children)
    : h.keyed('tr')(config.key, attributes, config.children)
}

export type CellConfig = Readonly<{
  children: ReadonlyArray<Html | string>
  /** Columns the cell spans. */
  colSpan?: number
  className?: string
}>

/** A column header: a `<th scope="col">` in the muted header style. */
export const head = <Message>(
  config: CellConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.th(
    [
      h.Scope('col'),
      ...(config.colSpan === undefined ? [] : [h.Colspan(config.colSpan)]),
      h.Class(cn(HEAD_CLASS_NAME, config.className)),
    ],
    config.children,
  )

export const cell = <Message>(
  config: CellConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.td(
    [
      ...(config.colSpan === undefined ? [] : [h.Colspan(config.colSpan)]),
      h.Class(cn(CELL_CLASS_NAME, config.className)),
    ],
    config.children,
  )
