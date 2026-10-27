import { Interruptible } from 'foldkit/command'
import { Command, click, expect, given, role, scene, text } from 'foldkit/scene'
import { describe, test } from 'vitest'

import {
  CancelWaitForChunk,
  CancelWaitForPreparation,
  Message,
  WaitForChunk,
  WaitForPreparation,
  init,
  update,
  view,
} from './agent-status'

const progress = role('progressbar', { name: 'Qwen 2.5 0.5B' })
const start = role('button', { name: 'Start download' })
const cancel = role('button', { name: 'Cancel' })
const preparingSpinner = role('status', { name: 'Preparing' })

const receiveChunk = (megabytes: number) =>
  Command.resolve(WaitForChunk, Message.CompletedWaitForChunk({ megabytes }))

const finishPreparation = Command.resolve(
  WaitForPreparation,
  Message.CompletedWaitForPreparation(),
)

describe('Agent status card', () => {
  test('starts idle with the model details and nothing downloading', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Agent status')).toExist(),
      expect(text('Idle')).toExist(),
      expect(progress).toHaveAttr('aria-valuenow', '0'),
      expect(text('0 / 398 MB')).toExist(),
      expect(text('Size')).toExist(),
      expect(text('398 MB')).toExist(),
      expect(text('Backend')).toExist(),
      expect(text('WebGPU')).toExist(),
      expect(start).toBeEnabled(),
      expect(cancel).toBeDisabled(),
      expect(preparingSpinner).toBeAbsent(),
    )
  })

  test('starting begins a download that advances chunk by chunk', () => {
    scene(
      { update, view },
      given(init()),
      click(start),
      Command.expectExact(WaitForChunk()),
      expect(text('Downloading')).toExist(),
      expect(cancel).toBeEnabled(),
      expect(role('button', { name: 'Downloading…' })).toBeDisabled(),
      receiveChunk(100),
      expect(progress).toHaveAttr('aria-valuenow', '100'),
      expect(text('100 / 398 MB')).toExist(),
      receiveChunk(40),
      expect(progress).toHaveAttr('aria-valuenow', '140'),
      click(cancel),
      Command.resolve(
        CancelWaitForChunk(),
        Message.CompletedCancelWaitForChunk({
          outcome: Interruptible.Outcome.Interrupted(),
        }),
      ),
    )
  })

  test('a finished download prepares the runtime behind a spinner, then is ready', () => {
    scene(
      { update, view },
      given(init()),
      click(start),
      receiveChunk(100),
      receiveChunk(100),
      receiveChunk(100),
      receiveChunk(100),
      Command.expectExact(WaitForPreparation()),
      expect(text('Preparing')).toExist(),
      expect(preparingSpinner).toExist(),
      expect(progress).toHaveAttr('aria-valuenow', '398'),
      expect(progress).toHaveAttr('data-state', 'complete'),
      finishPreparation,
      expect(text('Ready')).toExist(),
      expect(preparingSpinner).toBeAbsent(),
      expect(cancel).toBeDisabled(),
      expect(role('button', { name: 'Download again' })).toBeEnabled(),
    )
  })

  test('cancelling a download returns to idle and zeroes the bar', () => {
    scene(
      { update, view },
      given(init()),
      click(start),
      receiveChunk(60),
      expect(progress).toHaveAttr('aria-valuenow', '60'),
      click(cancel),
      Command.expectHas(CancelWaitForChunk()),
      expect(text('Downloading')).toExist(),
      Command.resolve(
        CancelWaitForChunk(),
        Message.CompletedCancelWaitForChunk({
          outcome: Interruptible.Outcome.Interrupted(),
        }),
      ),
      expect(text('Idle')).toExist(),
      expect(progress).toHaveAttr('aria-valuenow', '0'),
      expect(start).toBeEnabled(),
      expect(cancel).toBeDisabled(),
    )
  })

  test('cancelling while preparing also returns to idle', () => {
    scene(
      { update, view },
      given(init()),
      click(start),
      receiveChunk(400),
      expect(preparingSpinner).toExist(),
      click(cancel),
      Command.resolve(
        CancelWaitForPreparation(),
        Message.CompletedCancelWaitForPreparation({
          outcome: Interruptible.Outcome.Interrupted(),
        }),
      ),
      expect(text('Idle')).toExist(),
      expect(preparingSpinner).toBeAbsent(),
    )
  })

  test('downloading again after ready starts over from zero', () => {
    scene(
      { update, view },
      given(init()),
      click(start),
      receiveChunk(400),
      finishPreparation,
      click(role('button', { name: 'Download again' })),
      expect(text('Downloading')).toExist(),
      expect(progress).toHaveAttr('aria-valuenow', '0'),
      receiveChunk(398),
      finishPreparation,
      expect(text('Ready')).toExist(),
    )
  })
})
