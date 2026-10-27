import { Array, Option, Schema, pipe } from 'effect'
import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'
import { defineTaggedUnion } from 'foldkit/schema'

import { DragAndDrop as FoldkitDragAndDrop } from '@foldkit/ui'
import type { DraggableConfig } from '@foldkit/ui/dragAndDrop'

import { cn } from './cn'
import * as Icon from './icon'
import * as Item from './item'

/**
 * DragAndDrop: the Mira look for Foldkit's `DragAndDrop` behaviour.
 *
 * Foldkit's DragAndDrop has no view: you render the rows and containers and
 * spread its attribute bundles onto them. The Model, Messages, `init`,
 * `update`, `subscriptions` and the `Reordered` / `Cancelled` OutMessages are
 * Foldkit's own; this module adds the styled parts, so a list drawn with
 * `list` looks like a stack of `Item` rows and keeps every ARIA role, key
 * binding and focus rule Foldkit sets:
 *
 *   DragAndDrop.list({
 *     model: model.dragAndDrop,
 *     toParentMessage: message => GotDragAndDropMessage({ message }),
 *     containerId: 'pinned',
 *     label: 'Pinned chats',
 *     items: model.pinned,
 *     itemToId: chat => chat.id,
 *     maybeDraggedItem,
 *     itemToContent: chat => [Item.title({ children: [chat.name] }, h)],
 *   }, h)
 *
 * Wire the four pieces Foldkit asks for: the Model field, an
 * `Update.foldChild` with a `foldOutMessage` that moves your data,
 * `DragAndDrop.subscriptions` lifted at the app root, and a `ghost` plus a
 * `liveRegion` rendered once beside the lists.
 *
 * While a pointer drag runs the source row stays put at half opacity
 * (`data-dragging`), a `bg-primary` line marks where the item will land and
 * the ghost follows the pointer. A keyboard drag moves the row itself through
 * the lists. The styled hooks are `data-dragging` on a row, `data-drag-over`
 * on the container under the item, and `data-horizontal` / `data-vertical`
 * for the orientation.
 */

export {
  Model,
  Message,
  OutMessage,
  DragState,
  FocusItem,
  ResolveKeyboardMove,
  init,
  update,
  subscriptions,
  isDragging,
  maybeDraggedItemId,
  maybeDropTarget,
  ghostStyle,
  draggable,
  droppable,
  sortable,
  type DraggableConfig,
  type DraggableMessage,
  type InitConfig,
} from '@foldkit/ui/dragAndDrop'

const ITEM_CLASS_NAME =
  'cursor-grab active:cursor-grabbing group-data-horizontal/drag-container:w-auto data-dragging:opacity-50'

const CONTAINER_CLASS_NAME =
  'group/drag-container flex min-h-12 flex-col rounded-lg border border-dashed border-transparent p-1 gap-1 transition-colors data-drag-over:border-ring data-drag-over:bg-accent/50 data-horizontal:flex-row'

const HANDLE_CLASS_NAME =
  'flex shrink-0 items-center self-center text-muted-foreground'

const INDICATOR_CLASS_NAME =
  'h-0.5 shrink-0 rounded-full bg-primary group-data-horizontal/drag-container:h-auto group-data-horizontal/drag-container:w-0.5 group-data-horizontal/drag-container:self-stretch'

const GHOST_CLASS_NAME =
  'w-auto max-w-xs min-w-48 cursor-grabbing bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10'

const LIVE_REGION_CLASS_NAME = 'sr-only'

export type ItemClassNameOptions = Readonly<{
  className?: string | undefined
}>

/** The row look: an outlined small `Item` that shows a grab cursor. */
export const itemClassName = (options: ItemClassNameOptions = {}): string =>
  cn(
    Item.className({ variant: 'outline', size: 'sm' }),
    ITEM_CLASS_NAME,
    options.className,
  )

export type ContainerClassNameOptions = Readonly<{
  className?: string | undefined
}>

/** The container look: a dashed outline that lights up under a dragged item. */
export const containerClassName = (
  options: ContainerClassNameOptions = {},
): string => cn(CONTAINER_CLASS_NAME, options.className)

export type ItemAttributesConfig<Message> = DraggableConfig<Message> &
  Readonly<{
    className?: string
  }>

const isBeingDragged = (
  model: FoldkitDragAndDrop.Model,
  itemId: string,
): boolean =>
  FoldkitDragAndDrop.isDragging(model) &&
  Option.exists(
    FoldkitDragAndDrop.maybeDraggedItemId(model),
    draggedItemId => draggedItemId === itemId,
  )

/** Attributes for a row: Foldkit's `draggable` bundle, the row classes and
 *  `data-dragging` while this row is the one being dragged. During a pointer
 *  drag the source row drops the bundle, so it no longer counts as a place to
 *  drop and the insertion index stays relative to the other rows. */
export const itemAttributes = <Message>(
  config: ItemAttributesConfig<Message>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Attribute<Message>> => {
  const { className: extraClassName, ...draggableConfig } = config
  const { model, itemId } = draggableConfig
  const isDragged = isBeingDragged(model, itemId)
  const rowAttributes = [
    h.DataAttribute('slot', 'item'),
    h.DataAttribute('size', 'sm'),
    ...(isDragged ? [h.DataAttribute('dragging', '')] : []),
    h.Class(itemClassName({ className: extraClassName })),
  ]

  return model.dragState._tag === 'Dragging' && isDragged
    ? rowAttributes
    : [...FoldkitDragAndDrop.draggable(draggableConfig, h), ...rowAttributes]
}

export type ContainerAttributesConfig = Readonly<{
  model: FoldkitDragAndDrop.Model
  containerId: string
  /** The accessible name of the list. */
  label: string
  className?: string
}>

const isDropTargetContainer = (
  model: FoldkitDragAndDrop.Model,
  containerId: string,
): boolean =>
  FoldkitDragAndDrop.isDragging(model) &&
  Option.exists(
    FoldkitDragAndDrop.maybeDropTarget(model),
    target => target.containerId === containerId,
  )

const orientationHook = (model: FoldkitDragAndDrop.Model): string =>
  model.orientation === 'Horizontal' ? 'horizontal' : 'vertical'

/** Attributes for a container: Foldkit's `droppable` bundle, the container
 *  classes and `data-drag-over` while the dragged item hovers over it. */
export const containerAttributes = <Message>(
  config: ContainerAttributesConfig,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Attribute<Message>> => [
  ...FoldkitDragAndDrop.droppable(config.containerId, config.label),
  h.DataAttribute(orientationHook(config.model), ''),
  ...(isDropTargetContainer(config.model, config.containerId)
    ? [h.DataAttribute('drag-over', '')]
    : []),
  h.Class(containerClassName({ className: config.className })),
]

/** The grip that tells a pointer user a row can be picked up. The whole row is
 *  the drag target, so the grip is decoration and stays out of the
 *  accessibility tree. */
export const handle = <Message>(h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.AriaHidden(true), h.Class(HANDLE_CLASS_NAME)],
    [Icon.gripVertical('size-4')],
  )

const indicatorAttributes = <Message>(
  h: HtmlBuilder<Message>,
): ReadonlyArray<Attribute<Message>> => [
  h.DataAttribute('slot', 'drag-indicator'),
  h.AriaHidden(true),
  h.Class(INDICATOR_CLASS_NAME),
]

/** The line that marks where the dragged item will land. */
export const indicator = <Message>(h: HtmlBuilder<Message>): Html =>
  h.div(indicatorAttributes(h))

export type GhostConfig<Row> = Readonly<{
  model: FoldkitDragAndDrop.Model
  maybeDraggedItem: Option.Option<Row>
  itemToContent: (item: Row) => ReadonlyArray<Html | string>
  className?: string
}>

/** The copy of the dragged row that follows the pointer. Render it once beside
 *  the lists; it is empty unless a pointer drag is running. */
export const ghost = <Row, Message>(
  config: GhostConfig<Row>,
  h: HtmlBuilder<Message>,
): Html =>
  pipe(
    Option.all({
      style: FoldkitDragAndDrop.ghostStyle(config.model),
      item: config.maybeDraggedItem,
    }),
    Option.match({
      onNone: () => h.empty,
      onSome: ({ style, item }) =>
        h.div(
          [
            h.Style(style),
            h.AriaHidden(true),
            h.DataAttribute('slot', 'drag-ghost'),
            h.Class(
              cn(
                itemClassName({ className: GHOST_CLASS_NAME }),
                config.className,
              ),
            ),
          ],
          [handle(h), ...config.itemToContent(item)],
        ),
    }),
  )

export type ListConfig<Row, Message> = Readonly<{
  model: FoldkitDragAndDrop.Model
  toParentMessage: (message: FoldkitDragAndDrop.DraggableMessage) => Message
  containerId: string
  /** The accessible name of the list. */
  label: string
  items: ReadonlyArray<Row>
  itemToId: (item: Row) => string
  /** The item being dragged, looked up across every list; none when idle. A
   *  keyboard drag shows it in the list it is moving through, which may not be
   *  the list that owns it. */
  maybeDraggedItem: Option.Option<Row>
  /** The children of a row, after the grip. */
  itemToContent: (item: Row) => ReadonlyArray<Html | string>
  className?: string
  itemClassName?: string
}>

/** A sortable container drawn as a stack of rows. It places the drop indicator
 *  and, for a keyboard drag, the lifted row, from the drag state in the Model.
 *  Pass the same `model` to every list that shares one drag. */
export const list = <Row, Message>(
  config: ListConfig<Row, Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const { model, containerId, itemToId } = config

  const isDraggedRow = (item: Row): boolean =>
    Option.exists(
      FoldkitDragAndDrop.maybeDraggedItemId(model),
      draggedId => draggedId === itemToId(item),
    )

  const maybeTargetIndex = pipe(
    FoldkitDragAndDrop.maybeDropTarget(model),
    Option.filter(target => target.containerId === containerId),
    Option.map(target => target.index),
  )

  const rowView = (item: Row, index: number): Html =>
    h.keyed('div')(
      itemToId(item),
      itemAttributes(
        {
          model,
          toParentMessage: config.toParentMessage,
          itemId: itemToId(item),
          containerId,
          index,
          ...(config.itemClassName === undefined
            ? {}
            : { className: config.itemClassName }),
        },
        h,
      ),
      [handle(h), ...config.itemToContent(item)],
    )

  const rowsWithIndicator = (targetIndex: number): ReadonlyArray<Html> =>
    insertAt(
      Array.map(config.items, rowView),
      positionOfNthOther(config.items, isDraggedRow, targetIndex),
      h.keyed('div')('drop-indicator', indicatorAttributes(h)),
    )

  const rowsWithLiftedItem = (targetIndex: number): ReadonlyArray<Html> =>
    insertAt(
      Array.map(
        Array.filter(config.items, item => !isDraggedRow(item)),
        rowView,
      ),
      targetIndex,
      Option.match(config.maybeDraggedItem, {
        onNone: () => h.empty,
        onSome: item => rowView(item, targetIndex),
      }),
    )

  const rowsWithoutLiftedItem = Array.map(
    Array.filter(config.items, item => !isDraggedRow(item)),
    rowView,
  )

  const rows = FoldkitDragAndDrop.DragState.matchOrElse<ReadonlyArray<Html>>(
    model.dragState,
    {
      Dragging: () =>
        Option.match(maybeTargetIndex, {
          onNone: () => Array.map(config.items, rowView),
          onSome: rowsWithIndicator,
        }),
      KeyboardDragging: () =>
        Option.match(maybeTargetIndex, {
          onNone: () => rowsWithoutLiftedItem,
          onSome: rowsWithLiftedItem,
        }),
    },
    () => Array.map(config.items, rowView),
  )

  return h.div(
    containerAttributes(
      {
        model,
        containerId,
        label: config.label,
        ...(config.className === undefined
          ? {}
          : { className: config.className }),
      },
      h,
    ),
    rows,
  )
}

const insertAt = (
  rows: ReadonlyArray<Html>,
  position: number,
  row: Html,
): ReadonlyArray<Html> =>
  pipe(
    Array.insertAt(rows, position, row),
    Option.getOrElse(() => [...rows, row]),
  )

const positionOfNthOther = <Row>(
  items: ReadonlyArray<Row>,
  isDragged: (item: Row) => boolean,
  otherIndex: number,
): number =>
  pipe(
    items,
    Array.map((item, position) => ({ item, position })),
    Array.filter(({ item }) => !isDragged(item)),
    Array.get(otherIndex),
    Option.match({
      onNone: () => items.length,
      onSome: ({ position }) => position,
    }),
  )

export type ListLabels = Readonly<{
  itemLabel: (itemId: string) => string
  containerLabel: (containerId: string) => string
}>

const Announcement = defineTaggedUnion({
  PickedUp: { label: Schema.String },
  MovedToContainer: { containerLabel: Schema.String, position: Schema.Number },
  MovedWithinContainer: {
    containerLabel: Schema.String,
    position: Schema.Number,
  },
  Dropped: {
    label: Schema.String,
    containerLabel: Schema.String,
    position: Schema.Number,
  },
  Cancelled: {},
})

const announcementToText = Announcement.match({
  PickedUp: ({ label }) =>
    `Picked up ${label}. Use the arrow keys to move within the list, Tab to move between lists, Space to drop, Escape to cancel.`,
  MovedToContainer: ({ containerLabel, position }) =>
    `Moved to ${containerLabel}, position ${position}.`,
  MovedWithinContainer: ({ containerLabel, position }) =>
    `Position ${position} in ${containerLabel}.`,
  Dropped: ({ label, containerLabel, position }) =>
    `Dropped ${label} in position ${position} of ${containerLabel}.`,
  Cancelled: () => 'Drag cancelled.',
})

/** What a screen reader should hear after a keyboard step: the item was picked
 *  up, moved to another list or moved within its list. None for any other
 *  change. Call it with the drag Models before and after `update`. */
export const maybeKeyboardAnnouncement = (
  labels: ListLabels,
  previous: FoldkitDragAndDrop.Model,
  next: FoldkitDragAndDrop.Model,
): Option.Option<string> =>
  Option.map(
    FoldkitDragAndDrop.DragState.matchOrElse<
      Option.Option<typeof Announcement.Type>
    >(
      next.dragState,
      {
        KeyboardDragging: nextState =>
          FoldkitDragAndDrop.DragState.matchOrElse<
            Option.Option<typeof Announcement.Type>
          >(
            previous.dragState,
            {
              Idle: () =>
                Option.some(
                  Announcement.PickedUp({
                    label: labels.itemLabel(nextState.itemId),
                  }),
                ),
              KeyboardDragging: previousState =>
                previousState.targetContainerId !== nextState.targetContainerId
                  ? Option.some(
                      Announcement.MovedToContainer({
                        containerLabel: labels.containerLabel(
                          nextState.targetContainerId,
                        ),
                        position: nextState.targetIndex + 1,
                      }),
                    )
                  : previousState.targetIndex !== nextState.targetIndex
                    ? Option.some(
                        Announcement.MovedWithinContainer({
                          containerLabel: labels.containerLabel(
                            nextState.targetContainerId,
                          ),
                          position: nextState.targetIndex + 1,
                        }),
                      )
                    : Option.none(),
            },
            () => Option.none(),
          ),
      },
      () => Option.none(),
    ),
    announcementToText,
  )

/** What a screen reader should hear when a drag ends. */
export const outMessageAnnouncement = (
  labels: ListLabels,
  outMessage: FoldkitDragAndDrop.OutMessage,
): string =>
  announcementToText(
    FoldkitDragAndDrop.OutMessage.match<typeof Announcement.Type>(outMessage, {
      Reordered: ({ itemId, toContainerId, toIndex }) =>
        Announcement.Dropped({
          label: labels.itemLabel(itemId),
          containerLabel: labels.containerLabel(toContainerId),
          position: toIndex + 1,
        }),
      Cancelled: () => Announcement.Cancelled(),
    }),
  )

/** The live region that carries the announcements. Render it once beside the
 *  lists, with the latest text from your Model. */
export const liveRegion = <Message>(
  announcement: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(LIVE_REGION_CLASS_NAME), h.AriaLive('assertive')],
    [announcement],
  )
