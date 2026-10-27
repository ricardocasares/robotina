import {
  Command,
  Mount,
  click,
  expect,
  given,
  role,
  scene,
  selector,
  text,
  type,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { Animation } from '@foldkit/ui'
import {
  AnchorCombobox,
  AttachComboboxPreventBlur,
  DetectMovementOrAnimationEnd,
  FocusInput,
  PortalComboboxBackdrop,
} from '@foldkit/ui/combobox'
import { Combobox } from '@whatsabi/ui'

import { Message, WaitForModelLoad, init, update, view } from './pick-model'

const acknowledgeToggle = Mount.resolve(
  AttachComboboxPreventBlur,
  Combobox.Message.CompletedAttachComboboxPreventBlur(),
)

const paintedAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation }),
  )

const settledAt = (generation: number) =>
  Command.resolve(
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation }),
  )

const leftAt = (generation: number) =>
  Command.resolve(
    DetectMovementOrAnimationEnd,
    Combobox.Message.GotAnimationMessage({
      message: Animation.Message.EndedAnimation({ generation }),
    }),
  )

const acknowledgeOpen = [
  Mount.resolve(AnchorCombobox, Combobox.Message.CompletedAnchorCombobox()),
  Mount.resolve(
    PortalComboboxBackdrop,
    Combobox.Message.CompletedPortalComboboxBackdrop(),
  ),
  paintedAt(1),
  settledAt(1),
] as const

const input = selector('#pick-model-input')
const summary = selector('#pick-model-summary')
const loadModel = role('button', { name: 'Load model' })
const qwen = role('option', { name: /Qwen3 0.6B/ })
const gemma = role('option', { name: /Gemma 4 E2B/ })
const smol = role('option', { name: /SmolLM2 360M/ })

const choose = (search: string) =>
  [
    type(input, search),
    ...acknowledgeOpen,
    click(search === 'qwen' ? qwen : gemma),
    Command.resolve(FocusInput, Combobox.Message.CompletedFocusInput()),
    paintedAt(2),
    leftAt(2),
    Mount.expectEnded(AnchorCombobox, PortalComboboxBackdrop),
  ] as const

describe('Pick a model card', () => {
  test('starts with an empty field, a hint and the Load model button disabled', () => {
    scene(
      { update, view },
      given(init()),
      acknowledgeToggle,
      expect(text('Pick a model')).toExist(),
      expect(input).toHaveAttr('role', 'combobox'),
      expect(input).toHaveAttr('placeholder', 'Search models'),
      expect(summary).toHaveText('Choose a model to see what it needs.'),
      expect(loadModel).toBeDisabled(),
      expect(loadModel).toHaveClass('bg-primary'),
      expect(text('Ready')).toBeAbsent(),
    )
  })

  test('typing filters the models and marks the recommended one', () => {
    scene(
      { update, view },
      given(init()),
      acknowledgeToggle,
      type(input, 'gemma'),
      ...acknowledgeOpen,
      expect(gemma).toExist(),
      expect(qwen).toBeAbsent(),
      expect(smol).toBeAbsent(),
    )

    scene(
      { update, view },
      given(init()),
      acknowledgeToggle,
      type(input, 'qw'),
      ...acknowledgeOpen,
      expect(qwen).toExist(),
      expect(qwen).toContainText('Recommended'),
      expect(gemma).toBeAbsent(),
    )
  })

  test('a model with no match shows the empty row', () => {
    scene(
      { update, view },
      given(init()),
      acknowledgeToggle,
      type(input, 'zzz'),
      paintedAt(1),
      settledAt(1),
      expect(role('status')).toHaveText('No models match.'),
    )
  })

  test('choosing a model shows what it needs and enables Load model', () => {
    scene(
      { update, view },
      given(init()),
      acknowledgeToggle,
      ...choose('gemma'),
      expect(input).toHaveValue('Gemma 4 E2B'),
      expect(summary).toContainText('WebGPU'),
      expect(summary).toContainText('3.4 GB'),
      expect(loadModel).not.toBeDisabled(),
    )
  })

  test('loading shows a spinner and then the Ready badge', () => {
    scene(
      { update, view },
      given(init()),
      acknowledgeToggle,
      ...choose('qwen'),
      click(loadModel),
      expect(role('status', { name: 'Loading the model' })).toExist(),
      expect(role('button', { name: 'Loading…' })).toBeDisabled(),
      Command.resolve(WaitForModelLoad, Message.CompletedWaitForModelLoad()),
      expect(role('status', { name: 'Loading the model' })).toBeAbsent(),
      expect(text('Ready')).toExist(),
      expect(loadModel).not.toBeDisabled(),
    )
  })
})
