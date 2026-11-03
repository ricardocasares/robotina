import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import {
  Playback,
  ended,
  formatSeconds,
  isActive,
  paused,
  playing,
  positionSecondsOf,
  progressed,
  seek,
  start,
  stop,
} from './playback'

const NOTE = 'them-note'
const OTHER = 'them-other'

const playingAt = (positionSeconds: number) =>
  Playback.Playing({
    messageId: NOTE,
    positionSeconds,
    maybeDurationSeconds: Option.some(12),
  })

describe('the player follows its element', () => {
  test('a note starts from where it was asked to and plays from there', () => {
    const starting = start(NOTE, 3)

    expect(isActive(starting, NOTE)).toBe(true)
    expect(positionSecondsOf(starting)).toBe(3)
    expect(playing(starting, NOTE)).toEqual(
      Playback.Playing({
        messageId: NOTE,
        positionSeconds: 3,
        maybeDurationSeconds: Option.none(),
      }),
    )
  })

  test('progress moves the position and learns the duration; a duration it cannot tell keeps the one it knew', () => {
    expect(progressed(playingAt(1), NOTE, 2, Option.none())).toEqual(
      playingAt(2),
    )
    expect(
      progressed(
        Playback.Playing({
          messageId: NOTE,
          positionSeconds: 0,
          maybeDurationSeconds: Option.none(),
        }),
        NOTE,
        1,
        Option.some(12),
      ),
    ).toEqual(playingAt(1))
  })

  test('a pause keeps the position and the duration', () => {
    expect(paused(playingAt(4), NOTE, 4.5)).toEqual(
      Playback.Paused({
        messageId: NOTE,
        positionSeconds: 4.5,
        maybeDurationSeconds: Option.some(12),
      }),
    )
  })

  test('the end leaves the note paused at the start', () => {
    expect(ended(playingAt(12), NOTE)).toEqual(
      Playback.Paused({
        messageId: NOTE,
        positionSeconds: 0,
        maybeDurationSeconds: Option.some(12),
      }),
    )
  })

  test('seeking a note on its way changes where it starts', () => {
    expect(seek(start(NOTE, 0), NOTE, 5)).toEqual(start(NOTE, 5))
    expect(seek(playingAt(1), NOTE, 5)).toEqual(playingAt(5))
  })

  test('events about another note change nothing', () => {
    const current = playingAt(1)

    expect(playing(start(OTHER, 0), NOTE)).toEqual(start(OTHER, 0))
    expect(paused(current, OTHER, 9)).toBe(current)
    expect(progressed(current, OTHER, 9, Option.none())).toBe(current)
    expect(ended(current, OTHER)).toBe(current)
    expect(stop(current, OTHER)).toBe(current)
  })

  test('stopping the note leaves the player idle', () => {
    expect(stop(playingAt(1), NOTE)).toEqual(Playback.Idle())
  })
})

describe('formatSeconds', () => {
  test('minutes and seconds, then hours past the hour', () => {
    expect(formatSeconds(0)).toBe('0:00')
    expect(formatSeconds(7.9)).toBe('0:07')
    expect(formatSeconds(83)).toBe('1:23')
    expect(formatSeconds(3723)).toBe('1:02:03')
  })
})
