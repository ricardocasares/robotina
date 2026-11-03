import { Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'

/**
 * Where the classification worker stands, for the shell's status icon: off
 * with the reason (no model downloaded, no classifier enabled), idle with
 * nothing queued, working through the queue, or stopped by a failure it
 * could not recover from.
 */
export const ClassificationState = defineTaggedUnion({
  Off: { reason: Schema.String },
  Idle: {},
  Working: { pending: Schema.Int },
  Failed: { reason: Schema.String },
})
export type ClassificationState = typeof ClassificationState.Type

export const label = (state: ClassificationState): string =>
  ClassificationState.match(state, {
    Off: () => 'Classification off',
    Idle: () => 'Classification idle',
    Working: () => 'Classifying messages',
    Failed: () => 'Classification failed',
  })

export const describe = (state: ClassificationState): string =>
  ClassificationState.match(state, {
    Off: ({ reason }) => `Classification off: ${reason}`,
    Idle: () => 'Classification idle · every message is scored',
    Working: ({ pending }) =>
      `Classifying messages · ${pending} ${pending === 1 ? 'message' : 'messages'} to go`,
    Failed: ({ reason }) => `Classification failed: ${reason}`,
  })

export const isWorking = (state: ClassificationState): boolean =>
  ClassificationState.matchOrElse<boolean>(
    state,
    { Working: () => true },
    () => false,
  )
