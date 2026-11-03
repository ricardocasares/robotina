import { Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

/**
 * The thread's one note player, for audio and video notes. At most one note
 * plays at a time, named by its message id. `Starting` is a note the person asked for whose element has
 * not begun playing yet; from then on the element's own events move it
 * between `Playing` and `Paused`, so the Model follows what the browser does
 * rather than what it was asked to do.
 */

export const Playback = defineTaggedUnion({
  Idle: {},
  Starting: { messageId: Schema.String, startSeconds: Schema.Number },
  Playing: {
    messageId: Schema.String,
    positionSeconds: Schema.Number,
    maybeDurationSeconds: Schema.Option(Schema.Number),
  },
  Paused: {
    messageId: Schema.String,
    positionSeconds: Schema.Number,
    maybeDurationSeconds: Schema.Option(Schema.Number),
  },
})
export type Playback = typeof Playback.Type

export const maybeActiveId = (playback: Playback): Option.Option<string> =>
  Playback.match<Option.Option<string>>(playback, {
    Idle: () => Option.none(),
    Starting: ({ messageId }) => Option.some(messageId),
    Playing: ({ messageId }) => Option.some(messageId),
    Paused: ({ messageId }) => Option.some(messageId),
  })

export const isActive = (playback: Playback, messageId: string): boolean =>
  Option.contains(maybeActiveId(playback), messageId)

/** Whether the note plays, or is on its way to: not when it waits or there is none. */
export const isPlaying = (playback: Playback): boolean =>
  Playback.matchOrElse<boolean>(
    playback,
    { Starting: () => true, Playing: () => true },
    () => false,
  )

/** Where the note stands: its position, or where it will start from. */
export const positionSecondsOf = (playback: Playback): number =>
  Playback.match<number>(playback, {
    Idle: () => 0,
    Starting: ({ startSeconds }) => startSeconds,
    Playing: ({ positionSeconds }) => positionSeconds,
    Paused: ({ positionSeconds }) => positionSeconds,
  })

const maybeDurationOf = (playback: Playback): Option.Option<number> =>
  Playback.matchOrElse<Option.Option<number>>(
    playback,
    {
      Playing: ({ maybeDurationSeconds }) => maybeDurationSeconds,
      Paused: ({ maybeDurationSeconds }) => maybeDurationSeconds,
    },
    () => Option.none(),
  )

export const start = (messageId: string, startSeconds: number): Playback =>
  Playback.Starting({ messageId, startSeconds })

/** The element began playing `messageId`; anything about another note is stale. */
export const playing = (playback: Playback, messageId: string): Playback =>
  isActive(playback, messageId)
    ? Playback.Playing({
        messageId,
        positionSeconds: positionSecondsOf(playback),
        maybeDurationSeconds: maybeDurationOf(playback),
      })
    : playback

export const paused = (
  playback: Playback,
  messageId: string,
  positionSeconds: number,
): Playback =>
  isActive(playback, messageId)
    ? Playback.Paused({
        messageId,
        positionSeconds,
        maybeDurationSeconds: maybeDurationOf(playback),
      })
    : playback

/** The element moved on; a duration it does not know keeps the one it knew. */
export const progressed = (
  playback: Playback,
  messageId: string,
  positionSeconds: number,
  maybeDurationSeconds: Option.Option<number>,
): Playback =>
  Playback.matchOrElse<Playback>(
    playback,
    {
      Playing: current =>
        current.messageId === messageId
          ? Playback.Playing({
              messageId,
              positionSeconds,
              maybeDurationSeconds: Option.orElse(
                maybeDurationSeconds,
                () => current.maybeDurationSeconds,
              ),
            })
          : playback,
      Paused: current =>
        current.messageId === messageId
          ? Playback.Paused({
              messageId,
              positionSeconds,
              maybeDurationSeconds: Option.orElse(
                maybeDurationSeconds,
                () => current.maybeDurationSeconds,
              ),
            })
          : playback,
    },
    () => playback,
  )

/** The person moved the note's position: a note on its way starts from there, one that plays or waits moves there. */
export const seek = (
  playback: Playback,
  messageId: string,
  positionSeconds: number,
): Playback =>
  Playback.matchOrElse<Playback>(
    playback,
    {
      Starting: current =>
        current.messageId === messageId
          ? Playback.Starting({ messageId, startSeconds: positionSeconds })
          : playback,
    },
    () => progressed(playback, messageId, positionSeconds, Option.none()),
  )

/** The note played to the end: it waits at the start, ready to play again. */
export const ended = (playback: Playback, messageId: string): Playback =>
  paused(playback, messageId, 0)

export const stop = (playback: Playback, messageId: string): Playback =>
  isActive(playback, messageId) ? Playback.Idle() : playback

/** `m:ss`, or `h:mm:ss` past the hour. */
export const formatSeconds = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor((whole % 3600) / 60)
  const secondsPart = globalThis.String(whole % 60).padStart(2, '0')

  return hours > 0
    ? `${hours}:${globalThis.String(minutes).padStart(2, '0')}:${secondsPart}`
    : `${minutes}:${secondsPart}`
}
