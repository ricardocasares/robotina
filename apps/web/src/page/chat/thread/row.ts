import { Array, Match, Option, Record, String } from 'effect'
import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'

import { Button, Icon, Separator, Skeleton, Spinner, cn } from '@robotina/ui'

import {
  type ChatMessage,
  MessageContent,
  idOf,
  previewText,
} from '../../../domain/chatMessage'
import type { DeliveryStatus } from '../../../domain/chatMessage'
import { type Directory, senderName } from '../../../domain/directory'
import * as MediaSize from '../../../domain/mediaSize'
import { MediaState, isLoading, maybeUrl } from '../../../domain/mediaState'
import { clock } from '../../../domain/messageTime'
import * as Playback from '../../../domain/playback'
import { ThreadRow } from '../../../domain/thread'
import type { Bar } from '../../../domain/verdict'
import * as Waveform from '../../../domain/waveform'

/**
 * The rows of the message list: the mark of the conversation's beginning,
 * the day separators and the bubbles. A bubble is mine (right, in the
 * primary colour) or theirs (left, muted); in a group, theirs carry the
 * sender's name. A photo, a video or a GIF fills its bubble at the size the
 * sender recorded (a GIF loops without sound, a video waits for the reader
 * to download it and plays with the browser's controls), with the sender's
 * inline thumbnail behind the box until the media shows. A sticker stands on
 * its own without a bubble, and so does a video note, as a circle that plays
 * through the thread's note player. Audio is a player over the note's
 * waveform. Documents are an icon and a line of text, a deleted or
 * unsupported message is dimmed, and a system message is a centred note.
 */

export const BEGINNING_ROW_HEIGHT_PX = 40

export const DAY_ROW_HEIGHT_PX = 36

export const MESSAGE_ROW_HEIGHT_PX = 52

const MEDIA_BOUNDS: MediaSize.Bounds = {
  maxWidth: 260,
  maxHeight: 320,
  minWidth: 120,
  minHeight: 96,
}

/** The box of a photo or a video whose message did not say how big it is. */
const UNKNOWN_MEDIA_SIZE: MediaSize.MediaSize = { width: 260, height: 195 }

const STICKER_SIZE_PX = 128

const VIDEO_NOTE_SIZE_PX = 224

const WAVEFORM_BAR_COUNT = 36

const MIN_BAR_HEIGHT_PERCENT = 12

const SEEK_STEP_SECONDS = 0.1

/** What a bubble adds around its media: padding, the footer line and the gaps. */
const MEDIA_CHROME_HEIGHT_PX = 32

const CAPTION_HEIGHT_PX = 22

/** What a sticker or a video note adds under its media: the clock's pill and the gap. */
const STANDALONE_CHROME_HEIGHT_PX = 30

const AUDIO_ROW_HEIGHT_PX = 76

/** One answer of the distribution, with its own colour. */
export type ChipBar = Readonly<Bar & { hue: number }>

/** One verdict as a bubble shows it: a dot in the colour of the answer; the question and the whole distribution (`bars`) are the tooltip's, and the name, the answer and its probability its accessible name. `key` names the chip among a thread's. */
export type Chip = Readonly<{
  key: string
  name: string
  /** The classifier's question, at the top of the tooltip. */
  question: string
  /** The colour of the most likely answer, which the chip takes. */
  hue: number
  label: string
  strength: number
  bars: ReadonlyArray<ChipBar>
}>

export type RowInputs<Message> = Readonly<{
  directory: Directory
  isGroup: boolean
  media: Record.ReadonlyRecord<string, MediaState>
  playback: Playback.Playback
  /** The verdict chips of a message, none for a message without verdicts shown. */
  chipsOf: (messageId: string) => ReadonlyArray<Chip>
  /** One chip, as the thread draws it: a tooltip trigger. */
  chipView: (chip: Chip) => Html
  /** Whether `Next match` last went to this message, so its bubble stands out. */
  isCurrentMatch: (messageId: string) => boolean
  /** What clicking "Use as test example" on a message asks of the thread; `None` for a message that cannot be a test. */
  toUseAsTestMessage: (message: ChatMessage) => Option.Option<Message>
  toDownloadMediaMessage: (messageId: string) => Message
  toRetryMediaMessage: (messageId: string) => Message
  toFailedShowMediaMessage: (messageId: string, url: string) => Message
  toPlayNoteMessage: (messageId: string) => Message
  toPauseNoteMessage: (messageId: string) => Message
  toNotePositionMessage: (messageId: string, positionSeconds: number) => Message
  /** What makes an element the thread's note player for `messageId`: the id the note Commands find it by and the Mount that plays it. */
  toNotePlayerAttributes: (
    messageId: string,
    url: string,
  ) => ReadonlyArray<Attribute<Message>>
}>

/** Which side of the thread a message sits on, and so which colours it is drawn in. */
type Side = 'Mine' | 'Theirs'

const sideOf = (message: ChatMessage): Side =>
  message.isFromMe ? 'Mine' : 'Theirs'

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

/** The ticks sit on the primary colour inside my bubbles, and on the page under a sticker. */
type TickSurface = 'Bubble' | 'Page'

const PENDING_TICK_CLASS_NAME: Record.ReadonlyRecord<TickSurface, string> = {
  Bubble: 'text-primary-foreground/60',
  Page: 'text-muted-foreground',
}

const READ_TICK_CLASS_NAME: Record.ReadonlyRecord<TickSurface, string> = {
  Bubble: 'text-brand dark:text-brand-foreground',
  Page: 'text-brand',
}

const statusIcon = (status: DeliveryStatus, surface: TickSurface): Html => {
  const pending = `size-3.5 ${PENDING_TICK_CLASS_NAME[surface]}`
  const read = `size-3.5 ${READ_TICK_CLASS_NAME[surface]}`

  return Match.value(status).pipe(
    Match.withReturnType<Html>(),
    Match.when('Error', () => Icon.circleX('size-3.5 text-destructive')),
    Match.when('Pending', () => Icon.clock(pending)),
    Match.when('Sent', () => Icon.check(pending)),
    Match.when('Delivered', () => Icon.checkCheck(pending)),
    Match.when('Read', () => Icon.checkCheck(read)),
    Match.when('Played', () => Icon.checkCheck(read)),
    Match.exhaustive,
  )
}

const statusTicks = <Message>(
  status: DeliveryStatus,
  surface: TickSurface,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [h.Class('inline-flex items-center')],
    [
      statusIcon(status, surface),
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

const textLine = <Message>(text: string, h: HtmlBuilder<Message>): Html =>
  h.p([h.Class('text-xs/relaxed break-words whitespace-pre-wrap')], [text])

const authorLine = <Message>(
  message: ChatMessage,
  inputs: RowInputs<Message>,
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

/** Out of sight until the bubble is hovered or one has focus; a touch screen cannot hover, so they stay there. */
const CHIPS_CLASS_NAME =
  'mr-auto flex flex-wrap items-center gap-1 pr-2 opacity-0 group-hover/bubble:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100'

/** The verdicts of an incoming message, at the start of its footer, shown on hover; nothing for a message without any. */
const chipsOf = <Message>(
  message: ChatMessage,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(inputs.chipsOf(idOf(message.key)), {
    onEmpty: () => h.empty,
    onNonEmpty: chips =>
      h.span(
        [
          h.Class(CHIPS_CLASS_NAME),
          h.Role('group'),
          h.AriaLabel('Classification'),
        ],
        Array.map(chips, inputs.chipView),
      ),
  })

const USE_AS_TEST_LABEL = 'Use as test example'

const USE_AS_TEST_CLASS_NAME =
  '-my-0.5 opacity-0 group-hover/bubble:opacity-100 hover:bg-background/60 focus-visible:opacity-100'

/** The hover button that turns a message into a test case; nothing for a message that cannot be one. */
const useAsTestButton = <Message>(
  message: ChatMessage,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(inputs.toUseAsTestMessage(message), {
    onNone: () => h.empty,
    onSome: onClick =>
      Button.view(
        {
          variant: 'ghost',
          size: 'icon-xs',
          onClick,
          className: USE_AS_TEST_CLASS_NAME,
          attributes: [h.AriaLabel(USE_AS_TEST_LABEL)],
          children: [Icon.flaskConical('')],
        },
        h,
      ),
  })

const footerLine = <Message>(
  message: ChatMessage,
  surface: TickSurface,
  h: HtmlBuilder<Message>,
  trailing: Html = h.empty,
  leading: Html = h.empty,
): Html =>
  h.span(
    [
      h.Class(
        'mt-0.5 flex items-center justify-end gap-1 text-[0.625rem] tabular-nums',
      ),
    ],
    [
      leading,
      h.span([h.Class('opacity-70')], [clock(message.timestamp)]),
      message.isFromMe ? statusTicks(message.status, surface, h) : h.empty,
      trailing,
    ],
  )

// MEDIA

/** Media the thread has not asked for yet is about to be: it reads as loading. */
const mediaStateOf = <Message>(
  message: ChatMessage,
  inputs: RowInputs<Message>,
): MediaState =>
  Option.getOrElse(Record.get(inputs.media, idOf(message.key)), () =>
    MediaState.Loading(),
  )

const RETRY_LABEL = 'Try again'

const WAITING_LABEL = 'Waiting for the connection'

const retryButton = <Message>(
  message: ChatMessage,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  Button.view(
    {
      variant: 'outline',
      size: 'xs',
      onClick: inputs.toRetryMediaMessage(idOf(message.key)),
      className: 'bg-background text-foreground',
      children: [RETRY_LABEL],
    },
    h,
  )

const BUTTON_VARIANT: Record.ReadonlyRecord<Side, Button.Variant> = {
  Mine: 'secondary',
  Theirs: 'default',
}

/** A round button in the middle of the media's box that downloads it. */
const downloadPrompt = <Message>(
  message: ChatMessage,
  label: string,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('relative flex size-full items-center justify-center')],
    [
      Button.view(
        {
          variant: BUTTON_VARIANT[sideOf(message)],
          size: 'icon-lg',
          onClick: inputs.toDownloadMediaMessage(idOf(message.key)),
          className: 'rounded-full',
          attributes: [h.AriaLabel(`Download the ${label}`)],
          children: [Icon.download('size-4')],
        },
        h,
      ),
    ],
  )

const FRAME_CLASS_NAME: Record.ReadonlyRecord<Side, string> = {
  Mine: 'bg-primary-foreground/10',
  Theirs: 'bg-foreground/5',
}

/** The sender's inline thumbnail, blurred because it is tiny, behind whatever stands in for the media. */
const thumbnailBackdrop = <Message>(
  maybeThumbnail: Option.Option<string>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeThumbnail, {
    onNone: () => h.empty,
    onSome: url =>
      h.img([
        h.Src(url),
        h.Alt(''),
        h.AriaHidden(true),
        h.Class('absolute inset-0 size-full scale-110 object-cover blur-md'),
      ]),
  })

const loadingView = <Message>(
  icon: Html,
  label: string,
  hasThumbnail: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  hasThumbnail
    ? h.div(
        [h.Class('relative flex size-full items-center justify-center')],
        [
          h.span(
            [
              h.Class(
                'flex size-8 items-center justify-center rounded-full bg-background/80 text-foreground',
              ),
            ],
            [Spinner.view({ label: `Loading ${label}` }, h)],
          ),
        ],
      )
    : h.div(
        [h.Class('relative flex size-full items-center justify-center')],
        [
          Skeleton.view({ className: 'absolute inset-0 rounded-none' }, h),
          h.span([h.Class('relative opacity-50')], [icon]),
          h.span([h.Class('sr-only')], [`Loading ${label}`]),
        ],
      )

/** Over a thumbnail, what the box says sits on a card, so it reads on any picture. */
const NOTICE_CARD_CLASS_NAME =
  'flex flex-col items-center gap-1.5 rounded-lg bg-background/80 px-2.5 py-1.5 text-foreground'

const noticeView = <Message>(
  hasThumbnail: boolean,
  children: ReadonlyArray<Html>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.Class(
        'relative flex size-full flex-col items-center justify-center gap-1.5 p-2 text-center text-[0.625rem]',
      ),
    ],
    hasThumbnail
      ? [h.div([h.Class(NOTICE_CARD_CLASS_NAME)], children)]
      : children,
  )

/** A box of the media's size that stands in for it until it shows, and says why when it cannot. */
const mediaPlaceholder = <Message>(
  message: ChatMessage,
  state: MediaState,
  icon: Html,
  label: string,
  maybeThumbnail: Option.Option<string>,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const hasThumbnail = Option.isSome(maybeThumbnail)

  return h.div(
    [h.Class('relative size-full')],
    [
      thumbnailBackdrop(maybeThumbnail, h),
      MediaState.match<Html>(state, {
        Loading: () => loadingView(icon, label, hasThumbnail, h),
        Ready: () => h.empty,
        NotDownloaded: () => downloadPrompt(message, label, inputs, h),
        AwaitingConnection: () =>
          noticeView(
            hasThumbnail,
            [
              h.span([h.Class('opacity-70')], [icon]),
              h.span([h.Class('opacity-70')], [WAITING_LABEL]),
            ],
            h,
          ),
        Failed: ({ reason }) =>
          noticeView(
            hasThumbnail,
            [
              h.span([h.Class('opacity-70')], [icon]),
              h.span([h.Class('opacity-80')], [reason]),
              retryButton(message, inputs, h),
            ],
            h,
          ),
      }),
    ],
  )
}

const mediaBoxOf = (
  maybeSize: Option.Option<MediaSize.MediaSize>,
): MediaSize.MediaSize =>
  MediaSize.fit(
    Option.getOrElse(maybeSize, () => UNKNOWN_MEDIA_SIZE),
    MEDIA_BOUNDS,
  )

/** The box a photo, a video or a GIF is drawn in, of the size its message records, so the row does not grow when the media arrives. */
const mediaFrame = <Message>(
  message: ChatMessage,
  maybeSize: Option.Option<MediaSize.MediaSize>,
  state: MediaState,
  children: ReadonlyArray<Html>,
  h: HtmlBuilder<Message>,
): Html => {
  const box = mediaBoxOf(maybeSize)

  return h.div(
    [
      h.Class(
        `relative max-w-full overflow-hidden rounded-xl ${FRAME_CLASS_NAME[sideOf(message)]}`,
      ),
      h.Style({
        width: `${box.width}px`,
        'aspect-ratio': `${box.width} / ${box.height}`,
      }),
      h.AriaBusy(isLoading(state)),
    ],
    children,
  )
}

const shownImage = <Message>(
  message: ChatMessage,
  url: string,
  alt: string,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  h.a(
    [
      h.Href(url),
      h.Target('_blank'),
      h.Rel('noopener'),
      h.Title('Open the photo in a new tab'),
      h.Class('block size-full'),
    ],
    [
      h.img([
        h.Src(url),
        h.Alt(alt),
        h.Decoding('async'),
        h.Class('size-full object-cover'),
        h.OnError(inputs.toFailedShowMediaMessage(idOf(message.key), url)),
      ]),
    ],
  )

const imageView = <Message>(
  message: ChatMessage,
  maybeCaption: Option.Option<string>,
  maybeSize: Option.Option<MediaSize.MediaSize>,
  maybeThumbnail: Option.Option<string>,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const state = mediaStateOf(message, inputs)
  const alt = Option.getOrElse(maybeCaption, () => 'Photo')

  return mediaFrame(
    message,
    maybeSize,
    state,
    [
      MediaState.matchOrElse<Html>(
        state,
        { Ready: ({ url }) => shownImage(message, url, alt, inputs, h) },
        () =>
          mediaPlaceholder(
            message,
            state,
            Icon.image('size-6'),
            'photo',
            maybeThumbnail,
            inputs,
            h,
          ),
      ),
    ],
    h,
  )
}

// VIDEO

const videoKindLabel = (isGif: boolean): string => (isGif ? 'GIF' : 'video')

/** A GIF loops without sound as soon as it shows, the way the sender saw it; a video waits for the browser's controls. */
const shownVideo = <Message>(
  message: ChatMessage,
  url: string,
  isGif: boolean,
  label: string,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const onError = h.OnError(
    inputs.toFailedShowMediaMessage(idOf(message.key), url),
  )

  return isGif
    ? h.video([
        h.Src(url),
        h.Autoplay(true),
        h.Loop(true),
        h.Muted(true),
        h.Playsinline(true),
        h.AriaLabel(label),
        h.Class('size-full object-cover'),
        onError,
      ])
    : h.video([
        h.Src(url),
        h.Controls(true),
        h.Preload('metadata'),
        h.Playsinline(true),
        h.AriaLabel(label),
        h.Class('size-full object-contain'),
        onError,
      ])
}

/** On the box until the media shows: "GIF", or the video's length. */
const videoBadge = <Message>(
  isGif: boolean,
  maybeSeconds: Option.Option<number>,
  h: HtmlBuilder<Message>,
): Html =>
  h.span(
    [
      h.Class(
        'pointer-events-none absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-background/80 px-1.5 text-[0.625rem] font-medium text-foreground tabular-nums',
      ),
    ],
    isGif
      ? ['GIF']
      : [
          Icon.video('size-3'),
          Option.match(maybeSeconds, {
            onNone: () => h.span([h.Class('sr-only')], ['Video']),
            onSome: seconds => h.span([], [Playback.formatSeconds(seconds)]),
          }),
        ],
  )

/** Whether the box still waits for the media: the badge says what is coming. */
const showsVideoBadge = (state: MediaState): boolean =>
  MediaState.matchOrElse<boolean>(
    state,
    { Loading: () => true, NotDownloaded: () => true },
    () => false,
  )

const videoView = <Message>(
  message: ChatMessage,
  maybeCaption: Option.Option<string>,
  isGif: boolean,
  maybeSize: Option.Option<MediaSize.MediaSize>,
  maybeSeconds: Option.Option<number>,
  maybeThumbnail: Option.Option<string>,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const state = mediaStateOf(message, inputs)
  const kind = videoKindLabel(isGif)
  const label = Option.getOrElse(maybeCaption, () => (isGif ? 'GIF' : 'Video'))

  return mediaFrame(
    message,
    maybeSize,
    state,
    [
      MediaState.matchOrElse<Html>(
        state,
        {
          Ready: ({ url }) => shownVideo(message, url, isGif, label, inputs, h),
        },
        () =>
          mediaPlaceholder(
            message,
            state,
            Icon.video('size-6'),
            kind,
            maybeThumbnail,
            inputs,
            h,
          ),
      ),
      showsVideoBadge(state) ? videoBadge(isGif, maybeSeconds, h) : h.empty,
    ],
    h,
  )
}

const captionLine = <Message>(
  maybeCaption: Option.Option<string>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeCaption, {
    onNone: () => h.empty,
    onSome: caption => h.div([h.Class('px-1.5 pt-1')], [textLine(caption, h)]),
  })

const stickerView = <Message>(
  message: ChatMessage,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const state = mediaStateOf(message, inputs)

  return h.div(
    [
      h.Class('flex items-center justify-center overflow-hidden rounded-2xl'),
      h.Style({
        width: `${STICKER_SIZE_PX}px`,
        height: `${STICKER_SIZE_PX}px`,
      }),
    ],
    [
      MediaState.matchOrElse<Html>(
        state,
        {
          Ready: ({ url }) =>
            h.img([
              h.Src(url),
              h.Alt('Sticker'),
              h.Decoding('async'),
              h.Class('size-full object-contain'),
              h.OnError(
                inputs.toFailedShowMediaMessage(idOf(message.key), url),
              ),
            ]),
        },
        () =>
          h.div(
            [h.Class('size-full bg-muted text-foreground')],
            [
              mediaPlaceholder(
                message,
                state,
                Icon.sticker('size-6'),
                'sticker',
                Option.none(),
                inputs,
                h,
              ),
            ],
          ),
      ),
    ],
  )
}

// AUDIO

type Track = Readonly<{
  positionSeconds: number
  maybeDurationSeconds: Option.Option<number>
  isActive: boolean
  isPlaying: boolean
}>

/** Where the note stands: the player's position and duration while it is the active note, the message's duration otherwise. */
const trackOf = (
  messageId: string,
  maybeSeconds: Option.Option<number>,
  playback: Playback.Playback,
): Track => {
  if (!Playback.isActive(playback, messageId)) {
    return {
      positionSeconds: 0,
      maybeDurationSeconds: maybeSeconds,
      isActive: false,
      isPlaying: false,
    }
  }

  return Playback.Playback.match<Track>(playback, {
    Idle: () => ({
      positionSeconds: 0,
      maybeDurationSeconds: maybeSeconds,
      isActive: false,
      isPlaying: false,
    }),
    Starting: ({ startSeconds }) => ({
      positionSeconds: startSeconds,
      maybeDurationSeconds: maybeSeconds,
      isActive: true,
      isPlaying: true,
    }),
    Playing: ({ positionSeconds, maybeDurationSeconds }) => ({
      positionSeconds,
      maybeDurationSeconds: Option.orElse(
        maybeDurationSeconds,
        () => maybeSeconds,
      ),
      isActive: true,
      isPlaying: true,
    }),
    Paused: ({ positionSeconds, maybeDurationSeconds }) => ({
      positionSeconds,
      maybeDurationSeconds: Option.orElse(
        maybeDurationSeconds,
        () => maybeSeconds,
      ),
      isActive: true,
      isPlaying: false,
    }),
  })
}

const playedFractionOf = ({
  positionSeconds,
  maybeDurationSeconds,
}: Track): number =>
  Option.match(
    Option.filter(maybeDurationSeconds, duration => duration > 0),
    {
      onNone: () => 0,
      onSome: duration => Math.min(1, positionSeconds / duration),
    },
  )

const audioKindLabel = (isVoiceNote: boolean): string =>
  isVoiceNote ? 'voice message' : 'audio'

const playButton = <Message>(
  message: ChatMessage,
  track: Track,
  isVoiceNote: boolean,
  state: MediaState,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const messageId = idOf(message.key)
  const kind = audioKindLabel(isVoiceNote)
  const variant = BUTTON_VARIANT[sideOf(message)]
  const className = 'rounded-full'

  return MediaState.match<Html>(state, {
    Loading: () =>
      Button.view(
        {
          variant,
          size: 'icon-lg',
          isDisabled: true,
          className,
          children: [Spinner.view({ label: `Loading the ${kind}` }, h)],
        },
        h,
      ),
    NotDownloaded: () =>
      Button.view(
        {
          variant,
          size: 'icon-lg',
          onClick: inputs.toDownloadMediaMessage(messageId),
          className,
          attributes: [h.AriaLabel(`Download the ${kind}`)],
          children: [Icon.download('size-4')],
        },
        h,
      ),
    AwaitingConnection: () =>
      Button.view(
        {
          variant,
          size: 'icon-lg',
          isDisabled: true,
          className,
          attributes: [h.AriaLabel(`Play the ${kind}`)],
          children: [Icon.play('size-4 fill-current')],
        },
        h,
      ),
    Failed: () =>
      Button.view(
        {
          variant,
          size: 'icon-lg',
          onClick: inputs.toRetryMediaMessage(messageId),
          className,
          attributes: [h.AriaLabel(`${RETRY_LABEL} to load the ${kind}`)],
          children: [Icon.refreshCw('size-4')],
        },
        h,
      ),
    Ready: () =>
      track.isPlaying
        ? Button.view(
            {
              variant,
              size: 'icon-lg',
              onClick: inputs.toPauseNoteMessage(messageId),
              className,
              attributes: [h.AriaLabel(`Pause the ${kind}`)],
              children: [Icon.pause('size-4 fill-current')],
            },
            h,
          )
        : Button.view(
            {
              variant,
              size: 'icon-lg',
              onClick: inputs.toPlayNoteMessage(messageId),
              className,
              attributes: [h.AriaLabel(`Play the ${kind}`)],
              children: [Icon.play('size-4 fill-current')],
            },
            h,
          ),
  })
}

const PLAYED_BAR_CLASS_NAME: Record.ReadonlyRecord<Side, string> = {
  Mine: 'bg-primary-foreground',
  Theirs: 'bg-brand',
}

const UNPLAYED_BAR_CLASS_NAME: Record.ReadonlyRecord<Side, string> = {
  Mine: 'bg-primary-foreground/40',
  Theirs: 'bg-foreground/25',
}

const waveformBars = <Message>(
  waveform: Waveform.Waveform,
  playedFraction: number,
  side: Side,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [
      h.AriaHidden(true),
      h.Class('flex h-full items-center justify-between gap-px'),
    ],
    Array.map(Waveform.levels(waveform, WAVEFORM_BAR_COUNT), (level, index) =>
      h.span([
        h.Class(
          `w-0.75 shrink-0 rounded-full ${
            index / WAVEFORM_BAR_COUNT < playedFraction
              ? PLAYED_BAR_CLASS_NAME[side]
              : UNPLAYED_BAR_CLASS_NAME[side]
          }`,
        ),
        h.Style({
          height: `${Math.max(MIN_BAR_HEIGHT_PERCENT, Math.round(level * 100))}%`,
        }),
      ]),
    ),
  )

/** A note without a waveform (audio rather than a voice message) is a plain track. */
const progressTrack = <Message>(
  playedFraction: number,
  side: Side,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.AriaHidden(true), h.Class('flex h-full items-center')],
    [
      h.div(
        [
          h.Class(
            `relative h-1 w-full overflow-hidden rounded-full ${UNPLAYED_BAR_CLASS_NAME[side]}`,
          ),
        ],
        [
          h.div([
            h.Class(`absolute inset-y-0 left-0 ${PLAYED_BAR_CLASS_NAME[side]}`),
            h.Style({ width: `${Math.round(playedFraction * 100)}%` }),
          ]),
        ],
      ),
    ],
  )

/** The waveform, with a transparent range input over it that seeks the note and gives it a keyboard. */
const audioTrack = <Message>(
  message: ChatMessage,
  waveform: Waveform.Waveform,
  isVoiceNote: boolean,
  track: Track,
  isReady: boolean,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const side = sideOf(message)
  const playedFraction = playedFractionOf(track)
  const durationSeconds = Option.getOrElse(track.maybeDurationSeconds, () => 0)
  const messageId = idOf(message.key)

  return h.div(
    [
      h.Class(
        'relative h-8 min-w-0 flex-1 rounded-md has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
      ),
    ],
    [
      Array.isReadonlyArrayNonEmpty(waveform)
        ? waveformBars(waveform, playedFraction, side, h)
        : progressTrack(playedFraction, side, h),
      h.input([
        h.Type('range'),
        h.Min('0'),
        h.Max(globalThis.String(durationSeconds)),
        h.Step(globalThis.String(SEEK_STEP_SECONDS)),
        h.Value(globalThis.String(track.positionSeconds)),
        h.Disabled(!isReady || durationSeconds <= 0),
        h.AriaLabel(`Position in the ${audioKindLabel(isVoiceNote)}`),
        h.AriaValuetext(
          `${Playback.formatSeconds(track.positionSeconds)} of ${Playback.formatSeconds(durationSeconds)}`,
        ),
        h.OnInput(value =>
          inputs.toNotePositionMessage(messageId, globalThis.Number(value)),
        ),
        h.Class(
          'absolute inset-0 size-full cursor-pointer appearance-none opacity-0 disabled:cursor-default',
        ),
      ]),
    ],
  )
}

const durationLabel = (track: Track): string =>
  Option.match(track.maybeDurationSeconds, {
    onNone: () => '',
    onSome: Playback.formatSeconds,
  })

/** Under the player, on the left: where the note stands, or why it cannot play. */
const audioStatus = (track: Track, state: MediaState): string =>
  MediaState.match<string>(state, {
    Loading: () => durationLabel(track),
    NotDownloaded: () => durationLabel(track),
    Ready: () =>
      track.isActive
        ? Playback.formatSeconds(track.positionSeconds)
        : durationLabel(track),
    AwaitingConnection: () => WAITING_LABEL,
    Failed: ({ reason }) => reason,
  })

const audioView = <Message>(
  message: ChatMessage,
  isVoiceNote: boolean,
  maybeSeconds: Option.Option<number>,
  waveform: Waveform.Waveform,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const state = mediaStateOf(message, inputs)
  const track = trackOf(idOf(message.key), maybeSeconds, inputs.playback)
  const isReady = Option.isSome(maybeUrl(state))

  return h.div(
    [h.Class('flex w-56 max-w-full flex-col gap-0.5 pt-0.5 sm:w-64')],
    [
      h.div(
        [h.Class('flex items-center gap-2')],
        [
          playButton(message, track, isVoiceNote, state, inputs, h),
          audioTrack(message, waveform, isVoiceNote, track, isReady, inputs, h),
        ],
      ),
      h.div(
        [
          h.Class(
            'flex items-center justify-between gap-2 text-[0.625rem] tabular-nums',
          ),
        ],
        [
          h.span(
            [h.Class('flex min-w-0 items-center gap-1 opacity-70')],
            [
              isVoiceNote ? Icon.mic('size-3 shrink-0') : h.empty,
              h.span([h.Class('truncate')], [audioStatus(track, state)]),
            ],
          ),
          footerLine(message, 'Bubble', h),
        ],
      ),
    ],
  )
}

// VIDEO NOTES

const VIDEO_NOTE_KIND = 'video message'

/** The note's first frame while it is not the one on. */
const stillVideoNote = <Message>(
  message: ChatMessage,
  url: string,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('video')(idOf(message.key), [
    h.Src(url),
    h.Preload('metadata'),
    h.Playsinline(true),
    h.AriaHidden(true),
    h.OnClick(inputs.toPlayNoteMessage(idOf(message.key))),
    h.Class('size-full cursor-pointer object-cover'),
    h.OnError(inputs.toFailedShowMediaMessage(idOf(message.key), url)),
  ])

/**
 * The note that is on is the thread's note player: the click on the circle
 * plays or pauses it, and the player's events move the Model.
 *
 * NOTE: keyed apart from the still, so the note becoming the one on puts a
 * fresh element in the page and the player's Mount runs for it.
 */
const activeVideoNote = <Message>(
  message: ChatMessage,
  url: string,
  track: Track,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const messageId = idOf(message.key)

  return h.keyed('video')(`${messageId}-player`, [
    ...inputs.toNotePlayerAttributes(messageId, url),
    h.Src(url),
    h.Preload('auto'),
    h.Playsinline(true),
    h.AriaHidden(true),
    h.OnClick(
      track.isPlaying
        ? inputs.toPauseNoteMessage(messageId)
        : inputs.toPlayNoteMessage(messageId),
    ),
    h.Class('size-full cursor-pointer object-cover'),
  ])
}

/** Play in the middle of the circle; while the note plays, Pause shows on hover and on focus. */
const videoNoteButton = <Message>(
  message: ChatMessage,
  track: Track,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const messageId = idOf(message.key)

  return h.div(
    [
      h.Class(
        'pointer-events-none absolute inset-0 flex items-center justify-center',
      ),
    ],
    [
      track.isPlaying
        ? Button.view(
            {
              variant: BUTTON_VARIANT[sideOf(message)],
              size: 'icon-lg',
              onClick: inputs.toPauseNoteMessage(messageId),
              className:
                'pointer-events-auto rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
              attributes: [h.AriaLabel(`Pause the ${VIDEO_NOTE_KIND}`)],
              children: [Icon.pause('size-4 fill-current')],
            },
            h,
          )
        : Button.view(
            {
              variant: BUTTON_VARIANT[sideOf(message)],
              size: 'icon-lg',
              onClick: inputs.toPlayNoteMessage(messageId),
              className: 'pointer-events-auto rounded-full',
              attributes: [h.AriaLabel(`Play the ${VIDEO_NOTE_KIND}`)],
              children: [Icon.play('size-4 fill-current')],
            },
            h,
          ),
    ],
  )
}

/** On the circle while it can play: where the note stands while it is on, its length otherwise. */
const videoNoteBadge = <Message>(
  track: Track,
  h: HtmlBuilder<Message>,
): Html => {
  const time = track.isActive
    ? Playback.formatSeconds(track.positionSeconds)
    : durationLabel(track)

  return h.span(
    [
      h.Class(
        'pointer-events-none absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-background/80 px-1.5 text-[0.625rem] font-medium text-foreground tabular-nums',
      ),
    ],
    [
      Icon.video('size-3'),
      String.isEmpty(time)
        ? h.span([h.Class('sr-only')], ['Video message'])
        : h.span([], [time]),
    ],
  )
}

/** Whether the circle shows its badge: not over the reason it cannot play. */
const showsVideoNoteBadge = (state: MediaState): boolean =>
  MediaState.matchOrElse<boolean>(
    state,
    { AwaitingConnection: () => false, Failed: () => false },
    () => true,
  )

const videoNoteView = <Message>(
  message: ChatMessage,
  maybeSeconds: Option.Option<number>,
  maybeThumbnail: Option.Option<string>,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const state = mediaStateOf(message, inputs)
  const track = trackOf(idOf(message.key), maybeSeconds, inputs.playback)

  return h.div(
    [
      h.Class(
        'group relative overflow-hidden rounded-full bg-muted text-foreground',
      ),
      h.Style({
        width: `${VIDEO_NOTE_SIZE_PX}px`,
        height: `${VIDEO_NOTE_SIZE_PX}px`,
      }),
      h.AriaBusy(isLoading(state)),
    ],
    [
      MediaState.matchOrElse<Html>(
        state,
        {
          Ready: ({ url }) =>
            h.div(
              [h.Class('size-full')],
              [
                track.isActive
                  ? activeVideoNote(message, url, track, inputs, h)
                  : stillVideoNote(message, url, inputs, h),
                videoNoteButton(message, track, inputs, h),
              ],
            ),
        },
        () =>
          mediaPlaceholder(
            message,
            state,
            Icon.video('size-6'),
            VIDEO_NOTE_KIND,
            maybeThumbnail,
            inputs,
            h,
          ),
      ),
      showsVideoNoteBadge(state) ? videoNoteBadge(track, h) : h.empty,
    ],
  )
}

// BUBBLES

const BUBBLE_CLASS_NAME: Record.ReadonlyRecord<Side, string> = {
  Mine: 'flex max-w-[85%] flex-col rounded-2xl rounded-br-sm bg-primary text-primary-foreground sm:max-w-[75%]',
  Theirs:
    'flex max-w-[85%] flex-col rounded-2xl rounded-bl-sm bg-muted text-foreground sm:max-w-[75%]',
}

const ALIGNMENT_CLASS_NAME: Record.ReadonlyRecord<Side, string> = {
  Mine: 'flex w-full justify-end',
  Theirs: 'flex w-full justify-start',
}

const CURRENT_MATCH_CLASS_NAME = 'ring-2 ring-ring/50'

const bubble = <Message>(
  message: ChatMessage,
  paddingClassName: string,
  children: ReadonlyArray<Html>,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const isCurrentMatch = inputs.isCurrentMatch(idOf(message.key))

  return h.div(
    [
      h.Class(ALIGNMENT_CLASS_NAME[sideOf(message)]),
      ...(isCurrentMatch ? [h.DataAttribute('current-match', '')] : []),
    ],
    [
      h.div(
        [
          h.Class(
            cn(
              'group/bubble',
              BUBBLE_CLASS_NAME[sideOf(message)],
              paddingClassName,
              isCurrentMatch ? CURRENT_MATCH_CLASS_NAME : undefined,
            ),
          ),
        ],
        children,
      ),
    ],
  )
}

const TEXT_PADDING_CLASS_NAME = 'px-3 py-1.5'

const otherContentView = <Message>(
  content: MessageContent,
  h: HtmlBuilder<Message>,
): Html =>
  MessageContent.match<Html>(content, {
    Text: ({ text }) => textLine(text, h),
    Image: () => mediaLine(Icon.image('size-3.5 shrink-0'), content, h),
    Video: () => mediaLine(Icon.video('size-3.5 shrink-0'), content, h),
    Audio: () => mediaLine(Icon.mic('size-3.5 shrink-0'), content, h),
    Document: () => mediaLine(Icon.fileText('size-3.5 shrink-0'), content, h),
    Sticker: () => mediaLine(Icon.sticker('size-3.5 shrink-0'), content, h),
    Reaction: () => h.empty,
    AlternateVersion: () => h.empty,
    Deleted: () => dimmedLine(content, h),
    System: () => h.empty,
    Unsupported: () => dimmedLine(content, h),
  })

const textBubble = <Message>(
  message: ChatMessage,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  bubble(
    message,
    TEXT_PADDING_CLASS_NAME,
    [
      authorLine(message, inputs, h),
      otherContentView(message.content, h),
      footerLine(
        message,
        'Bubble',
        h,
        useAsTestButton(message, inputs, h),
        chipsOf(message, inputs, h),
      ),
    ],
    inputs,
    h,
  )

/** A photo, a video or a GIF fills its bubble, with the caption under it. */
const mediaBubble = <Message>(
  message: ChatMessage,
  media: Html,
  maybeCaption: Option.Option<string>,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  bubble(
    message,
    'p-1',
    [
      h.div([h.Class('px-1.5')], [authorLine(message, inputs, h)]),
      media,
      captionLine(maybeCaption, h),
      h.div(
        [h.Class('px-1.5')],
        [
          footerLine(
            message,
            'Bubble',
            h,
            useAsTestButton(message, inputs, h),
            chipsOf(message, inputs, h),
          ),
        ],
      ),
    ],
    inputs,
    h,
  )

const audioBubble = <Message>(
  message: ChatMessage,
  isVoiceNote: boolean,
  maybeSeconds: Option.Option<number>,
  waveform: Waveform.Waveform,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  bubble(
    message,
    'px-2 py-1.5',
    [
      authorLine(message, inputs, h),
      audioView(message, isVoiceNote, maybeSeconds, waveform, inputs, h),
    ],
    inputs,
    h,
  )

const STANDALONE_COLUMN_CLASS_NAME: Record.ReadonlyRecord<Side, string> = {
  Mine: 'flex flex-col items-end gap-0.5',
  Theirs: 'flex flex-col items-start gap-0.5',
}

/** A sticker or a video note stands on the page without a bubble; its clock sits under it on a small pill. */
const standaloneRow = <Message>(
  message: ChatMessage,
  media: Html,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(ALIGNMENT_CLASS_NAME[sideOf(message)])],
    [
      h.div(
        [h.Class(STANDALONE_COLUMN_CLASS_NAME[sideOf(message)])],
        [
          authorLine(message, inputs, h),
          media,
          h.div(
            [
              h.Class(
                'rounded-full bg-background/80 px-1.5 text-muted-foreground',
              ),
            ],
            [footerLine(message, 'Page', h)],
          ),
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
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  MessageContent.matchOrElse<Html>(
    message.content,
    {
      System: () => systemNote(message, h),
      Image: ({ maybeCaption, maybeSize, maybeThumbnail }) =>
        mediaBubble(
          message,
          imageView(
            message,
            maybeCaption,
            maybeSize,
            maybeThumbnail,
            inputs,
            h,
          ),
          maybeCaption,
          inputs,
          h,
        ),
      Video: ({
        maybeCaption,
        isGif,
        isVideoNote,
        maybeSize,
        maybeSeconds,
        maybeThumbnail,
      }) =>
        isVideoNote
          ? standaloneRow(
              message,
              videoNoteView(message, maybeSeconds, maybeThumbnail, inputs, h),
              inputs,
              h,
            )
          : mediaBubble(
              message,
              videoView(
                message,
                maybeCaption,
                isGif,
                maybeSize,
                maybeSeconds,
                maybeThumbnail,
                inputs,
                h,
              ),
              maybeCaption,
              inputs,
              h,
            ),
      Sticker: () =>
        standaloneRow(message, stickerView(message, inputs, h), inputs, h),
      Audio: ({ isVoiceNote, maybeSeconds, waveform }) =>
        audioBubble(message, isVoiceNote, maybeSeconds, waveform, inputs, h),
    },
    () => textBubble(message, inputs, h),
  )

/** The children of one row of the list. */
export const view = <Message>(
  row: ThreadRow,
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  ThreadRow.match<ReadonlyArray<Html>>(row, {
    Beginning: () => [beginningRow(h)],
    Day: ({ label }) => [dayRow(label, h)],
    Message: ({ message }) => [messageView(message, inputs, h)],
  })

const mediaHeightPx = (
  maybeCaption: Option.Option<string>,
  maybeSize: Option.Option<MediaSize.MediaSize>,
): number =>
  mediaBoxOf(maybeSize).height +
  MEDIA_CHROME_HEIGHT_PX +
  (Option.isSome(maybeCaption) ? CAPTION_HEIGHT_PX : 0)

const messageHeightPx = (message: ChatMessage): number =>
  MessageContent.matchOrElse<number>(
    message.content,
    {
      Image: ({ maybeCaption, maybeSize }) =>
        mediaHeightPx(maybeCaption, maybeSize),
      Video: ({ maybeCaption, isVideoNote, maybeSize }) =>
        isVideoNote
          ? VIDEO_NOTE_SIZE_PX + STANDALONE_CHROME_HEIGHT_PX
          : mediaHeightPx(maybeCaption, maybeSize),
      Sticker: () => STICKER_SIZE_PX + STANDALONE_CHROME_HEIGHT_PX,
      Audio: () => AUDIO_ROW_HEIGHT_PX,
    },
    () => MESSAGE_ROW_HEIGHT_PX,
  )

/** What a row is likely to measure, before the list has measured it. */
export const estimatedHeightPx = (row: ThreadRow): number =>
  ThreadRow.match(row, {
    Beginning: () => BEGINNING_ROW_HEIGHT_PX,
    Day: () => DAY_ROW_HEIGHT_PX,
    Message: ({ message }) => messageHeightPx(message),
  })
