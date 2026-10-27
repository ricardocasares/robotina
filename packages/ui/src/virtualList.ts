import { Submodel } from 'foldkit'
import { type Html, childAttributes } from 'foldkit/html'

import { VirtualList as FoldkitVirtualList } from '@foldkit/ui'
import type { ViewInputs as FoldkitViewInputs } from '@foldkit/ui/virtualList'

import { cn } from './cn'
import * as Item from './item'

/**
 * VirtualList: a Mira scroll area over Foldkit's `VirtualList` Submodel.
 *
 * The Model, Messages, `init`, `update` and the scroll helpers are Foldkit's
 * own; this module replaces the view. Only the rows in view plus an overscan
 * buffer are mounted, with spacers above and below keeping the scrollbar
 * honest. The viewport is the Mira scroll area (`rounded-lg`, a hairline ring,
 * a thin scrollbar) and each row is drawn like an `Item` of size `sm`, so
 * `itemToContent` returns the parts of a row (`Item.media`, `Item.content`):
 *
 *   h.submodel({
 *     slotId: model.messages.id,
 *     model: model.messages,
 *     view: VirtualList.view<Message>(),
 *     viewInputs: {
 *       items,
 *       itemToKey,
 *       itemToContent,
 *       label: 'Messages',
 *       className: 'h-96',
 *     },
 *     toParentMessage: message => GotMessagesMessage({ message }),
 *   })
 *
 * Give the viewport a height (`className: 'h-96'`): without one it grows to
 * fit its rows and never scrolls. Rows are `li` elements with `aria-posinset`
 * and `aria-setsize`, so assistive technology hears the position in the full
 * list.
 */

export {
  Model,
  Message,
  ContentAlignment,
  ScrollAlignment,
  ScrollTarget,
  init,
  update,
  informItemsChanged,
  scrollTo,
  scrollToEnd,
  scrollToIndex,
  scrollToKey,
  scrollToOffset,
  type InitConfig,
  type RowHeightInputs,
  type ScrollToOptions,
} from '@foldkit/ui/virtualList'

const VIEWPORT_CLASS_NAME =
  'relative overflow-auto rounded-lg ring-1 ring-foreground/10 outline-none [scrollbar-width:thin] [scrollbar-color:var(--border)_transparent] focus-visible:ring-2 focus-visible:ring-ring/30'

const ROW_CLASS_NAME = 'h-full flex-nowrap overflow-hidden'

export type ClassNameOptions = Readonly<{
  className?: string | undefined
}>

/** The viewport look, for a scroll area that is not a virtual list. */
export const className = (options: ClassNameOptions = {}): string =>
  cn(VIEWPORT_CLASS_NAME, options.className)

type DistributiveOmit<Type, Key extends PropertyKey> = Type extends unknown
  ? Omit<Type, Key>
  : never

export type ViewInputs<Row> = DistributiveOmit<
  FoldkitViewInputs<Row>,
  'itemToView' | 'containerClassName'
> &
  Readonly<{
    /** Builds the children of one row, laid out as the inside of an `Item`. */
    itemToContent: (item: Row, index: number) => ReadonlyArray<Html | string>
    /** The accessible name of the scrolling list. The viewport is focusable so
     *  the keyboard can scroll it. */
    label: string
    /** Merged onto the viewport. Give it a height. */
    className?: string
    /** Merged onto every row. */
    rowClassName?: string
  }>

export const view = <Row>(): Submodel.View<
  FoldkitVirtualList.Model,
  FoldkitVirtualList.Message,
  ViewInputs<Row>
> => {
  const foldkitView = FoldkitVirtualList.view<Row>()

  return Submodel.defineView<
    FoldkitVirtualList.Model,
    FoldkitVirtualList.Message,
    ViewInputs<Row>
  >((model, inputs, h) => {
    const {
      itemToContent,
      label,
      className: extraClassName,
      rowClassName,
      containerAttributes = [],
      ...foldkitInputs
    } = inputs

    return foldkitView(
      model,
      {
        ...foldkitInputs,
        itemToView: (item, index) =>
          h.div(
            [
              h.DataAttribute('slot', 'item'),
              h.DataAttribute('size', 'sm'),
              h.Class(
                Item.className({
                  size: 'sm',
                  className: cn(ROW_CLASS_NAME, rowClassName),
                }),
              ),
            ],
            itemToContent(item, index),
          ),
        containerClassName: className({ className: extraClassName }),
        containerAttributes: [
          ...childAttributes([h.AriaLabel(label), h.Tabindex(0)]),
          ...containerAttributes,
        ],
      },
      h,
    )
  })
}
