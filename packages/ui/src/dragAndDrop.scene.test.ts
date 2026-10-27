import { Array, Option, Schema } from 'effect'
import { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  all,
  expect,
  expectAll,
  expectIgnored,
  given,
  keydown,
  nth,
  scene,
  selector,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test, expect as vitestExpect } from 'vitest'

import * as DragAndDrop from './dragAndDrop'
import * as Item from './item'

type Chat = Readonly<{ id: string; name: string }>

const Chat = Schema.Struct({ id: Schema.String, name: Schema.String })

const Message = defineMessageUnion({
  GotDragAndDropMessage: { message: DragAndDrop.Message },
})
type Message = typeof Message.Type

const Model = Schema.Struct({
  dragAndDrop: DragAndDrop.Model,
  pinned: Schema.Array(Chat),
  archived: Schema.Array(Chat),
})
type Model = typeof Model.Type

const foldDragAndDrop = Update.foldChild({
  update: DragAndDrop.update,
  read: (model: Model) => Option.some(model.dragAndDrop),
  write: (model, nextDragAndDrop) =>
    modifyFields(model, { dragAndDrop: () => nextDragAndDrop }),
  toParentMessage: message => Message.GotDragAndDropMessage({ message }),
  foldOutMessage: () => stepModel => ({ model: stepModel }),
})

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotDragAndDropMessage: ({ message: dragAndDropMessage }) =>
      foldDragAndDrop(model, dragAndDropMessage),
  })

const ada: Chat = { id: 'ada', name: 'Ada Lovelace' }
const grace: Chat = { id: 'grace', name: 'Grace Hopper' }
const alan: Chat = { id: 'alan', name: 'Alan Turing' }
const edsger: Chat = { id: 'edsger', name: 'Edsger Dijkstra' }

const chatContent =
  (h: HtmlBuilder<Message>) =>
  (chat: Chat): ReadonlyArray<string | ReturnType<typeof Item.title>> => [
    Item.title({ children: [chat.name] }, h),
  ]

const maybeDraggedChat = (model: Model): Option.Option<Chat> =>
  Array.findFirst([...model.pinned, ...model.archived], chat =>
    Option.exists(
      DragAndDrop.maybeDraggedItemId(model.dragAndDrop),
      draggedId => draggedId === chat.id,
    ),
  )

const view = (model: Model, h: HtmlBuilder<Message>) => {
  const listConfig = {
    model: model.dragAndDrop,
    toParentMessage: (message: DragAndDrop.DraggableMessage) =>
      Message.GotDragAndDropMessage({ message }),
    itemToId: (chat: Chat) => chat.id,
    maybeDraggedItem: maybeDraggedChat(model),
    itemToContent: chatContent(h),
  }

  return h.div(
    [],
    [
      DragAndDrop.list(
        {
          ...listConfig,
          containerId: 'pinned',
          label: 'Pinned chats',
          items: model.pinned,
        },
        h,
      ),
      DragAndDrop.list(
        {
          ...listConfig,
          containerId: 'archived',
          label: 'Archived chats',
          items: model.archived,
        },
        h,
      ),
      DragAndDrop.ghost(
        {
          model: model.dragAndDrop,
          maybeDraggedItem: listConfig.maybeDraggedItem,
          itemToContent: listConfig.itemToContent,
        },
        h,
      ),
      DragAndDrop.liveRegion('Picked up Grace Hopper.', h),
    ],
  )
}

const withDragState =
  (dragState: DragAndDrop.DragState) =>
  (model: Model): Model =>
    modifyFields(model, {
      dragAndDrop: dragAndDrop =>
        modifyFields(dragAndDrop, { dragState: () => dragState }),
    })

const idle: Model = {
  dragAndDrop: DragAndDrop.init({ id: 'chats' }),
  pinned: [ada, grace, alan],
  archived: [edsger],
}

const origin = { screenX: 0, screenY: 0 }

const pressing = withDragState(
  DragAndDrop.DragState.Pending({
    itemId: 'grace',
    containerId: 'pinned',
    index: 1,
    origin,
  }),
)(idle)

const pointerDragging = withDragState(
  DragAndDrop.DragState.Dragging({
    itemId: 'grace',
    sourceContainerId: 'pinned',
    sourceIndex: 1,
    origin,
    current: { clientX: 40, clientY: 80 },
    maybeDropTarget: Option.some({ containerId: 'archived', index: 1 }),
  }),
)(idle)

const keyboardDragging = withDragState(
  DragAndDrop.DragState.KeyboardDragging({
    itemId: 'grace',
    sourceContainerId: 'pinned',
    sourceIndex: 1,
    targetContainerId: 'archived',
    targetIndex: 0,
  }),
)(idle)

const pinned = selector('[data-droppable-id="pinned"]')
const archived = selector('[data-droppable-id="archived"]')
const pinnedRows = all.selector('[data-droppable-id="pinned"] [role="option"]')
const archivedRows = all.selector(
  '[data-droppable-id="archived"] [role="option"]',
)
const indicators = all.selector('[data-slot="drag-indicator"]')
const graceRow = selector('[data-draggable-id="grace"]')
const adaRow = selector('[data-draggable-id="ada"]')

describe('DragAndDrop', () => {
  describe('at rest', () => {
    test("a container carries Foldkit's droppable bundle and the dashed look", () => {
      scene(
        { update, view },
        given(idle),
        expect(pinned).toHaveAttr('role', 'listbox'),
        expect(pinned).toHaveAttr('aria-label', 'Pinned chats'),
        expect(pinned).toHaveClass('border-dashed'),
        expect(pinned).toHaveClass('border-transparent'),
        expect(pinned).toHaveClass('rounded-lg'),
        expect(pinned).toHaveClass('data-drag-over:border-ring'),
        expect(pinned).toHaveClass('data-drag-over:bg-accent/50'),
        expect(pinned).toHaveAttr('data-vertical'),
        expect(pinned).not.toHaveAttr('data-drag-over'),
      )
    })

    test("a row carries Foldkit's draggable bundle and the outlined item look", () => {
      scene(
        { update, view },
        given(idle),
        expectAll(pinnedRows).toHaveCount(3),
        expect(adaRow).toHaveAttr('role', 'option'),
        expect(adaRow).toHaveAttr('aria-roledescription', 'draggable'),
        expect(adaRow).toHaveAttr('data-sortable-id', 'ada'),
        expect(adaRow).toHaveHandler('pointerdown'),
        expect(adaRow).toHaveClass('border-border'),
        expect(adaRow).toHaveClass('rounded-md'),
        expect(adaRow).toHaveClass('px-3'),
        expect(adaRow).toHaveClass('cursor-grab'),
        expect(adaRow).toHaveClass('data-dragging:opacity-50'),
        expect(adaRow).not.toHaveAttr('data-dragging'),
      )
    })

    test('each row starts with the grip and then its content', () => {
      scene(
        { update, view },
        given(idle),
        expect(selector('[data-draggable-id="ada"] span svg')).toExist(),
        expect(adaRow).toHaveText('Ada Lovelace'),
        expectAll(indicators).toBeEmpty(),
      )
    })

    test('a press that has not moved yet does not fade the row', () => {
      scene(
        { update, view },
        given(pressing),
        expect(graceRow).toExist(),
        expect(graceRow).not.toHaveAttr('data-dragging'),
        expectAll(indicators).toBeEmpty(),
      )
    })
  })

  describe('pointer drag', () => {
    test('the source row fades in place and leaves the drop slots', () => {
      scene(
        { update, view },
        given(pointerDragging),
        expectAll(pinnedRows).toHaveCount(2),
        expect(graceRow).toBeAbsent(),
        expect(
          selector('[data-droppable-id="pinned"] [data-dragging]'),
        ).toExist(),
        expect(
          selector('[data-droppable-id="pinned"] [data-dragging]'),
        ).toHaveText('Grace Hopper'),
        expect(
          selector('[data-droppable-id="pinned"] [data-dragging]'),
        ).not.toHaveAttr('data-draggable-id'),
      )
    })

    test('the container under the item lights up and shows the indicator', () => {
      scene(
        { update, view },
        given(pointerDragging),
        expect(archived).toHaveAttr('data-drag-over'),
        expect(pinned).not.toHaveAttr('data-drag-over'),
        expectAll(indicators).toHaveCount(1),
        expect(
          selector(
            '[data-droppable-id="archived"] [data-slot="drag-indicator"]',
          ),
        ).toHaveClass('bg-primary'),
        expect(selector('[data-slot="drag-indicator"]')).toHaveClass('h-0.5'),
      )
    })

    test('the ghost follows the pointer', () => {
      scene(
        { update, view },
        given(pointerDragging),
        expect(selector('[data-slot="drag-ghost"]')).toHaveStyle(
          'position',
          'fixed',
        ),
        expect(selector('[data-slot="drag-ghost"]')).toHaveStyle(
          'transform',
          'translate3d(40px, 80px, 0)',
        ),
        expect(selector('[data-slot="drag-ghost"]')).toHaveClass('shadow-md'),
        expect(selector('[data-slot="drag-ghost"]')).toHaveText('Grace Hopper'),
      )
    })

    test('without a pointer drag there is no ghost', () => {
      scene(
        { update, view },
        given(idle),
        expect(selector('[data-slot="drag-ghost"]')).toBeAbsent(),
      )
    })
  })

  describe('indicator placement', () => {
    const draggingGraceTo = (index: number): Model =>
      withDragState(
        DragAndDrop.DragState.Dragging({
          itemId: 'grace',
          sourceContainerId: 'pinned',
          sourceIndex: 1,
          origin,
          current: { clientX: 0, clientY: 0 },
          maybeDropTarget: Option.some({ containerId: 'pinned', index }),
        }),
      )(idle)

    const pinnedBlocks = all.selector('[data-droppable-id="pinned"] div')

    test('it lands before the nth row that is not the source', () => {
      scene(
        { update, view },
        given(draggingGraceTo(0)),
        expect(nth(pinnedBlocks, 0)).toHaveAttr('data-slot', 'drag-indicator'),
      )
      scene(
        { update, view },
        given(draggingGraceTo(1)),
        expect(nth(pinnedBlocks, 2)).toHaveAttr('data-dragging'),
        expect(nth(pinnedBlocks, 4)).toHaveAttr('data-slot', 'drag-indicator'),
        expect(nth(pinnedBlocks, 5)).toHaveAttr('data-draggable-id', 'alan'),
      )
    })

    test('it lands at the end past the last row', () => {
      scene(
        { update, view },
        given(draggingGraceTo(2)),
        expect(nth(pinnedBlocks, 6)).toHaveAttr('data-slot', 'drag-indicator'),
      )
    })
  })

  describe('keyboard drag', () => {
    test('the lifted row moves into the target list and keeps its handle', () => {
      scene(
        { update, view },
        given(keyboardDragging),
        expectAll(pinnedRows).toHaveCount(2),
        expectAll(archivedRows).toHaveCount(2),
        expect(
          selector(
            '[data-droppable-id="archived"] [data-draggable-id="grace"]',
          ),
        ).toHaveAttr('data-dragging'),
        expect(archived).toHaveAttr('data-drag-over'),
        expectAll(indicators).toBeEmpty(),
      )
    })

    test('the lifted row is announced as a draggable option', () => {
      scene(
        { update, view },
        given(keyboardDragging),
        expect(graceRow).toHaveAttr('role', 'option'),
        expect(graceRow).toHaveAttr('aria-roledescription', 'draggable'),
        expect(graceRow).toHaveClass('data-dragging:opacity-50'),
      )
    })

    test('pressing Space on a row lifts it', () => {
      scene(
        { update, view },
        given(idle),
        keydown(adaRow, ' '),
        expect(adaRow).toHaveAttr('data-dragging'),
        expect(pinned).toHaveAttr('data-drag-over'),
      )
    })

    test('other keys leave the row alone', () => {
      scene(
        { update, view },
        given(idle),
        keydown(adaRow, 'a'),
        expectIgnored(),
        expect(adaRow).not.toHaveAttr('data-dragging'),
      )
    })
  })

  describe('classes', () => {
    test('the consumer classes win over the defaults', () => {
      vitestExpect(DragAndDrop.itemClassName({ className: 'px-4' })).toContain(
        'px-4',
      )
      vitestExpect(
        DragAndDrop.itemClassName({ className: 'px-4' }),
      ).not.toContain('px-3')
      vitestExpect(
        DragAndDrop.containerClassName({ className: 'min-h-24' }),
      ).not.toContain('min-h-12')
    })

    test('the horizontal orientation sets its hook', () => {
      scene(
        {
          update,
          view: (model: Model, h: HtmlBuilder<Message>) =>
            h.div(
              DragAndDrop.containerAttributes(
                {
                  model: model.dragAndDrop,
                  containerId: 'strip',
                  label: 'Folders',
                },
                h,
              ),
            ),
        },
        given(
          modifyFields(idle, {
            dragAndDrop: () =>
              DragAndDrop.init({ id: 'folders', orientation: 'Horizontal' }),
          }),
        ),
        expect(selector('[data-droppable-id="strip"]')).toHaveAttr(
          'data-horizontal',
        ),
        expect(selector('[data-droppable-id="strip"]')).toHaveClass(
          'data-horizontal:flex-row',
        ),
      )
    })
  })

  describe('announcements', () => {
    const labels: DragAndDrop.ListLabels = {
      itemLabel: itemId => (itemId === 'grace' ? 'Grace Hopper' : itemId),
      containerLabel: containerId =>
        containerId === 'pinned' ? 'Pinned chats' : 'Archived chats',
    }

    const keyboardAt = (containerId: string, index: number) =>
      withDragState(
        DragAndDrop.DragState.KeyboardDragging({
          itemId: 'grace',
          sourceContainerId: 'pinned',
          sourceIndex: 1,
          targetContainerId: containerId,
          targetIndex: index,
        }),
      )(idle).dragAndDrop

    test('picking an item up says how to move it', () => {
      vitestExpect(
        DragAndDrop.maybeKeyboardAnnouncement(
          labels,
          idle.dragAndDrop,
          keyboardAt('pinned', 1),
        ),
      ).toStrictEqual(
        Option.some(
          'Picked up Grace Hopper. Use the arrow keys to move within the list, Tab to move between lists, Space to drop, Escape to cancel.',
        ),
      )
    })

    test('moving within a list gives the new position', () => {
      vitestExpect(
        DragAndDrop.maybeKeyboardAnnouncement(
          labels,
          keyboardAt('pinned', 1),
          keyboardAt('pinned', 0),
        ),
      ).toStrictEqual(Option.some('Position 1 in Pinned chats.'))
    })

    test('moving to another list names the list and the position', () => {
      vitestExpect(
        DragAndDrop.maybeKeyboardAnnouncement(
          labels,
          keyboardAt('pinned', 1),
          keyboardAt('archived', 0),
        ),
      ).toStrictEqual(Option.some('Moved to Archived chats, position 1.'))
    })

    test('a step that changes nothing says nothing', () => {
      vitestExpect(
        DragAndDrop.maybeKeyboardAnnouncement(
          labels,
          keyboardAt('pinned', 1),
          keyboardAt('pinned', 1),
        ),
      ).toStrictEqual(Option.none())
      vitestExpect(
        DragAndDrop.maybeKeyboardAnnouncement(
          labels,
          keyboardAt('pinned', 1),
          idle.dragAndDrop,
        ),
      ).toStrictEqual(Option.none())
    })

    test('a drop and a cancel are announced', () => {
      vitestExpect(
        DragAndDrop.outMessageAnnouncement(
          labels,
          DragAndDrop.OutMessage.Reordered({
            itemId: 'grace',
            fromContainerId: 'pinned',
            fromIndex: 1,
            toContainerId: 'archived',
            toIndex: 0,
          }),
        ),
      ).toBe('Dropped Grace Hopper in position 1 of Archived chats.')
      vitestExpect(
        DragAndDrop.outMessageAnnouncement(
          labels,
          DragAndDrop.OutMessage.Cancelled(),
        ),
      ).toBe('Drag cancelled.')
    })

    test('the live region is visually hidden and assertive', () => {
      scene(
        { update, view },
        given(idle),
        expect(selector('[aria-live="assertive"]')).toHaveClass('sr-only'),
        expect(selector('[aria-live="assertive"]')).toHaveText(
          'Picked up Grace Hopper.',
        ),
      )
    })
  })
})
