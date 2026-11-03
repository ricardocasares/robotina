import { Match, Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Icon, Separator } from '@robotina/ui'

import {
  type ChatMessage,
  MessageContent,
  previewText,
} from '../../../domain/chatMessage'
import type { DeliveryStatus } from '../../../domain/chatMessage'
import { type Directory, senderName } from '../../../domain/directory'
import { clock } from '../../../domain/messageTime'
import { ThreadRow } from '../../../domain/thread'

/**
 * The rows of the message list: the mark of the conversation's beginning,
 * the day separators and the bubbles. A bubble is mine (right, in the
 * primary colour) or theirs (left, muted); in a group, theirs carry the
 * sender's name. Media is an icon and a line of text, a deleted or
 * unsupported message is dimmed, and a system message is a centred note.
 */

export const BEGINNING_ROW_HEIGHT_PX = 40

export const DAY_ROW_HEIGHT_PX = 36

export const MESSAGE_ROW_HEIGHT_PX = 52

export type RowInputs = Readonly<{
  directory: Directory
  isGroup: boolean
}>

const MESSAGE_STATUS_LABEL = 'Delivery status'

const beginningRow = <Message>(h: HtmlBuilder<Message>): Html =>
  h.p(
    [
      h.Class(
        'w-full py-1.5 text-center text-xs/relaxed text-muted-foreground',
      ),
    ],
    ['This is the beginning of the conversation'],
  )

const dayRow = <Message>(label: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full items-center gap-3 py-2')],
    [
      Separator.view({ className: 'flex-1 shrink data-horizontal:w-auto' }, h),
      h.span([h.Class('text-[0.625rem] text-muted-foreground')], [label]),
      Separator.view({ className: 'flex-1 shrink data-horizontal:w-auto' }, h),
    ],
  )

const statusLabel = (status: DeliveryStatus): string =>
  Match.value(status).pipe(
    Match.withReturnType<string>(),
    Match.when('Error', () => 'Failed'),
    Match.when('Pending', () => 'Sending'),
    Match.when('Sent', () => 'Sent'),
    Match.when('Delivered', () => 'Delivered'),
    Match.when('Read', () => 'Read'),
    Match.when('Played', () => 'Played'),
    Match.exhaustive,
  )

const statusIcon = (status: DeliveryStatus): Html =>
  Match.value(status).pipe(
    Match.withReturnType<Html>(),
    Match.when('Error', () => Icon.circleX('size-3.5 text-destructive')),
    Match.when('Pending', () =>
      Icon.clock('size-3.5 text-primary-foreground/60'),
    ),
    Match.when('Sent', () => Icon.check('size-3.5 text-primary-foreground/60')),
    Match.when('Delivered', () =>
      Icon.checkCheck('size-3.5 text-primary-foreground/60'),
    ),
    Match.when('Read', () =>
      Icon.checkCheck('size-3.5 text-brand dark:text-brand-foreground'),
    ),
    Match.when('Played', () =>
      Icon.checkCheck('size-3.5 text-brand dark:text-brand-foreground'),
    ),
    Match.exhaustive,
  )

const statusTicks = <Message>(
  status: DeliveryStatus,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [h.Class('inline-flex items-center')],
    [
      statusIcon(status),
      h.span(
        [h.Class('sr-only')],
        [`${MESSAGE_STATUS_LABEL}: ${statusLabel(status)}`],
      ),
    ],
  )

const mediaLine = <Message>(
  icon: Html,
  content: MessageContent,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [h.Class('flex items-center gap-1.5 text-xs/relaxed break-words')],
    [icon, h.span([], [previewText(content)])],
  )

const dimmedLine = <Message>(
  content: MessageContent,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [h.Class('text-xs/relaxed break-words italic opacity-70')],
    [previewText(content)],
  )

const contentView = <Message>(
  content: MessageContent,
  h: HtmlBuilder<Message>,
): Html =>
  MessageContent.match<Html>(content, {
    Text: ({ text }) =>
      h.p([h.Class('text-xs/relaxed break-words whitespace-pre-wrap')], [text]),
    Image: () => mediaLine(Icon.image('size-3.5 shrink-0'), content, h),
    Video: () => mediaLine(Icon.video('size-3.5 shrink-0'), content, h),
    Audio: () => mediaLine(Icon.mic('size-3.5 shrink-0'), content, h),
    Document: () => mediaLine(Icon.fileText('size-3.5 shrink-0'), content, h),
    Sticker: () => mediaLine(Icon.sticker('size-3.5 shrink-0'), content, h),
    Reaction: () => h.empty,
    Deleted: () => dimmedLine(content, h),
    System: () => h.empty,
    Unsupported: () => dimmedLine(content, h),
  })

const authorLine = <Message>(
  message: ChatMessage,
  inputs: RowInputs,
  h: HtmlBuilder<Message>,
): Html => {
  if (message.isFromMe) {
    return h.span([h.Class('sr-only')], ['You'])
  }

  if (!inputs.isGroup) {
    return h.empty
  }

  return Option.match(message.maybeSender, {
    onNone: () => h.empty,
    onSome: sender =>
      h.p(
        [h.Class('text-[0.625rem] font-medium text-brand')],
        [senderName(inputs.directory, sender, message.maybePushName)],
      ),
  })
}

const footerLine = <Message>(
  message: ChatMessage,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [
      h.Class(
        'mt-0.5 flex items-center justify-end gap-1 text-[0.625rem] tabular-nums',
      ),
    ],
    [
      h.span([h.Class('opacity-70')], [clock(message.timestamp)]),
      message.isFromMe ? statusTicks(message.status, h) : h.empty,
    ],
  )

const bubbleView = <Message>(
  message: ChatMessage,
  inputs: RowInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.Class(
        message.isFromMe
          ? 'flex w-full justify-end'
          : 'flex w-full justify-start',
      ),
    ],
    [
      h.div(
        [
          h.Class(
            message.isFromMe
              ? 'flex max-w-[85%] flex-col rounded-2xl rounded-br-sm bg-primary px-3 py-1.5 text-primary-foreground sm:max-w-[75%]'
              : 'flex max-w-[85%] flex-col rounded-2xl rounded-bl-sm bg-muted px-3 py-1.5 text-foreground sm:max-w-[75%]',
          ),
        ],
        [
          authorLine(message, inputs, h),
          contentView(message.content, h),
          footerLine(message, h),
        ],
      ),
    ],
  )

const systemNote = <Message>(
  message: ChatMessage,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [
      h.Class(
        'w-full px-4 text-center text-[0.625rem] break-words text-muted-foreground',
      ),
    ],
    [previewText(message.content)],
  )

const messageView = <Message>(
  message: ChatMessage,
  inputs: RowInputs,
  h: HtmlBuilder<Message>,
): Html =>
  MessageContent.matchOrElse<Html>(
    message.content,
    { System: () => systemNote(message, h) },
    () => bubbleView(message, inputs, h),
  )

/** The children of one row of the list. */
export const view = <Message>(
  row: ThreadRow,
  inputs: RowInputs,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  ThreadRow.match<ReadonlyArray<Html>>(row, {
    Beginning: () => [beginningRow(h)],
    Day: ({ label }) => [dayRow(label, h)],
    Message: ({ message }) => [messageView(message, inputs, h)],
  })

/** What a row is likely to measure, before the list has measured it. */
export const estimatedHeightPx = (row: ThreadRow): number =>
  ThreadRow.match(row, {
    Beginning: () => BEGINNING_ROW_HEIGHT_PX,
    Day: () => DAY_ROW_HEIGHT_PX,
    Message: () => MESSAGE_ROW_HEIGHT_PX,
  })
