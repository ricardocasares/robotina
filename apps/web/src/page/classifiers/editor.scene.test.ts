import { Array, Option } from 'effect'
import {
  Command,
  Mount,
  all,
  click,
  expect,
  expectAll,
  expectOutMessage,
  given,
  nth,
  role,
  scene,
  selector,
  text,
  type as typeInto,
  withViewInputs,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, expect as expectValue, test } from 'vitest'

import { FakeClient } from '@robotina/ai-transformers/testing'
import { Animation, Dialog, RadioGroup } from '@robotina/ui'

import { EngineState } from '../../ai/engine'
import { DEFAULT_DECISION_MODEL_ID } from '../../domain/appSettings'
import type { Input as ClassificationInput } from '../../domain/classificationInput'
import { type Classifier, Kind } from '../../domain/classifier'
import { answerHue, listHue } from '../../domain/classifierColor'
import { Answer } from '../../domain/verdict'
import {
  DeleteClassifier,
  Message,
  type Model,
  OutMessage,
  SaveClassifier,
  Source,
  TryClassifier,
  TryFailure,
  TryState,
  init,
  update,
  view,
} from './editor'

const MODELS_HREF = '/settings/models/decision'

const QUESTION = 'Which part of the business is message for?'

const READY = EngineState.Ready({ runtime: FakeClient.defaultRuntime })

const stored: Classifier = {
  id: 'classifier-1',
  name: 'Area',
  question: QUESTION,
  kind: Kind.Choice({
    options: [
      { label: 'sales', maybeDescription: Option.some('Wants to buy') },
      { label: 'support', maybeDescription: Option.none() },
    ],
  }),
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version: 2,
  updatedAt: 1_700_000_000,
}

const sceneView = withViewInputs(view, { engine: READY })

const freshModel = (): Model => init(Source.New())

const storedModel = (): Model => init(Source.Existing({ classifier: stored }))

const withSample = (model: Model): Model =>
  update(model, Message.UpdatedSampleText({ value: 'Quiero comprar' })).model

const input: ClassificationInput = {
  chat: { name: 'Sample chat', kind: 'Person' },
  earlier: [{ from: 'Lucía', text: 'hola' }],
  message: {
    from: 'Contact',
    text: 'Quiero comprar',
    sentAt: '2026-11-03 10:00',
  },
}

const answer = Answer.Choice({
  label: 'sales',
  probabilities: { sales: 0.7, support: 0.3 },
  confidence: 0.4,
})

const withTryState = (model: Model, tryState: TryState): Model =>
  modifyFields(model, { tryState: () => tryState })

const name = role('textbox', { name: 'Name' })
const question = role('textbox', { name: 'Question' })
const save = role('button', { name: 'Save' })
const cancel = role('button', { name: 'Cancel' })
const remove = role('button', { name: 'Delete' })
const tryButton = role('button', { name: 'Try' })
const sample = role('textbox', { name: 'Message' })
const choiceCard = role('radio', { name: 'One of a list' })
const scoreCard = role('radio', { name: 'A level on a scale' })
const yesNoCard = role('radio', { name: 'Yes or no' })
const option = (index: number, part: string) =>
  role('textbox', { name: `Option ${index} ${part}` })
const level = (index: number, part: string) =>
  role('textbox', { name: `Level ${index} ${part}` })
const bars = all.role('progressbar')

const focusedKind = () =>
  Command.resolve(
    RadioGroup.FocusOption,
    RadioGroup.Message.CompletedFocusOption(),
  )

const selectKind = (card: typeof scoreCard) =>
  [click(card), focusedKind()] as const

describe('the form', () => {
  test('renders the question, the kinds, the switches and the actions', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expect(name).toHaveValue(''),
      expect(question).toHaveValue(''),
      expect(text(/Call the text message in your question/)).toExist(),
      expect(text('Write it in the language of the messages.')).toExist(),
      expect(choiceCard).toExist(),
      expect(scoreCard).toExist(),
      expect(yesNoCard).toExist(),
      expect(choiceCard).toBeChecked(),
      expect(role('switch', { name: 'On' })).toBeChecked(),
      expect(role('switch', { name: 'Enabled' })).not.toExist(),
      expect(
        text('Robotina answers this for every incoming message.'),
      ).toExist(),
      expect(role('switch', { name: 'Show in chat' })).toBeChecked(),
      expect(
        text('A coloured chip under each message with its answer.'),
      ).toExist(),
      expect(save).toExist(),
      expect(cancel).toExist(),
    )
  })

  test('shows a stored classifier as it was saved', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      expect(name).toHaveValue('Area'),
      expect(question).toHaveValue(QUESTION),
      expect(option(1, 'label')).toHaveValue('sales'),
      expect(option(1, 'description')).toHaveValue('Wants to buy'),
      expect(option(2, 'label')).toHaveValue('support'),
      expect(option(2, 'description')).toHaveValue(''),
    )
  })

  test('typing changes the draft', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      typeInto(name, 'Urgent'),
      typeInto(question, 'Does message need an answer today?'),
      expect(name).toHaveValue('Urgent'),
      expect(question).toHaveValue('Does message need an answer today?'),
    )
  })

  test('says what is missing under a field once it was touched', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expect(text('Give the classifier a name.')).not.toExist(),
      expect(text('Write the question.')).not.toExist(),
      typeInto(name, ''),
      expect(text('Give the classifier a name.')).toExist(),
      expect(text('Write the question.')).not.toExist(),
      typeInto(question, '  '),
      expect(text('Write the question.')).toExist(),
      typeInto(name, 'Urgent'),
      expect(text('Give the classifier a name.')).not.toExist(),
    )
  })

  test('the switches change the draft', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      click(role('switch', { name: 'On' })),
      click(role('switch', { name: 'Show in chat' })),
      expect(role('switch', { name: 'On' })).not.toBeChecked(),
      expect(role('switch', { name: 'Show in chat' })).not.toBeChecked(),
    )
  })
})

describe('the kind cards', () => {
  test('a choice edits options', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expect(option(1, 'label')).toExist(),
      expect(option(2, 'label')).toExist(),
      expect(level(1, 'label')).not.toExist(),
      expect(role('textbox', { name: 'What a yes looks like' })).not.toExist(),
      expect(text(/tends to pick it/)).toExist(),
    )
  })

  test('the scale card shows levels with the ends captioned', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      ...selectKind(scoreCard),
      expect(scoreCard).toBeChecked(),
      expect(level(1, 'label')).toExist(),
      expect(level(2, 'label')).toExist(),
      expect(level(3, 'label')).toExist(),
      expect(option(1, 'label')).not.toExist(),
      expect(text('lowest')).toExist(),
      expect(text('highest')).toExist(),
      expect(text(/Three levels work better than five/)).toExist(),
    )
  })

  test('the yes or no card shows the two descriptions', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      ...selectKind(yesNoCard),
      expect(yesNoCard).toBeChecked(),
      expect(role('textbox', { name: 'What a yes looks like' })).toExist(),
      expect(role('textbox', { name: 'What a no looks like' })).toExist(),
      expect(option(1, 'label')).not.toExist(),
      expect(level(1, 'label')).not.toExist(),
    )
  })

  test('going back to a kind finds what was typed there', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      typeInto(option(1, 'label'), 'sales'),
      ...selectKind(scoreCard),
      typeInto(level(1, 'label'), 'cold'),
      ...selectKind(yesNoCard),
      ...selectKind(choiceCard),
      expect(option(1, 'label')).toHaveValue('sales'),
      ...selectKind(scoreCard),
      expect(level(1, 'label')).toHaveValue('cold'),
    )
  })
})

describe('the option rows', () => {
  test('Add option appends a row', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expect(option(3, 'label')).not.toExist(),
      click(role('button', { name: 'Add option' })),
      expect(option(3, 'label')).toExist(),
      expect(option(3, 'label')).toHaveValue(''),
    )
  })

  test('Remove drops that row and the rows after it move up', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      click(role('button', { name: 'Add option' })),
      typeInto(option(1, 'label'), 'a'),
      typeInto(option(2, 'label'), 'b'),
      typeInto(option(3, 'label'), 'c'),
      click(role('button', { name: 'Remove option 2' })),
      expect(option(1, 'label')).toHaveValue('a'),
      expect(option(2, 'label')).toHaveValue('c'),
      expect(option(3, 'label')).not.toExist(),
    )
  })

  test('Remove is off at the minimum of two options', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expect(role('button', { name: 'Remove option 1' })).toBeDisabled(),
      expect(role('button', { name: 'Remove option 2' })).toBeDisabled(),
      click(role('button', { name: 'Add option' })),
      expect(role('button', { name: 'Remove option 1' })).toBeEnabled(),
    )
  })

  test('a scale moves a level down and up', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      ...selectKind(scoreCard),
      typeInto(level(1, 'label'), 'low'),
      typeInto(level(2, 'label'), 'mid'),
      typeInto(level(3, 'label'), 'high'),
      click(role('button', { name: 'Move level 1 down' })),
      expect(level(1, 'label')).toHaveValue('mid'),
      expect(level(2, 'label')).toHaveValue('low'),
      click(role('button', { name: 'Move level 3 up' })),
      expect(level(2, 'label')).toHaveValue('high'),
      expect(level(3, 'label')).toHaveValue('low'),
    )
  })

  test('the first level cannot move up and the last cannot move down', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      ...selectKind(scoreCard),
      expect(role('button', { name: 'Move level 1 up' })).toBeDisabled(),
      expect(role('button', { name: 'Move level 3 down' })).toBeDisabled(),
      expect(role('button', { name: 'Move level 1 down' })).toBeEnabled(),
    )
  })

  test('a choice has no move buttons', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expectAll(all.role('button', { name: /^Move/ })).toHaveCount(0),
    )
  })

  test('a scale stops adding levels at five', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      ...selectKind(scoreCard),
      click(role('button', { name: 'Add level' })),
      click(role('button', { name: 'Add level' })),
      expect(level(5, 'label')).toExist(),
      expect(role('button', { name: 'Add level' })).toBeDisabled(),
    )
  })

  test('a duplicate label is flagged on its row', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      typeInto(option(1, 'label'), 'sales'),
      typeInto(option(2, 'label'), 'Sales'),
      expect(text('"Sales" is used twice.')).toExist(),
    )
  })

  test('a missing label is flagged once the options were touched', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      typeInto(option(1, 'label'), 'sales'),
      expect(text('Option 2 needs a label.')).toExist(),
    )
  })

  test('a catch-all label gets a warning but can be saved', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      typeInto(option(2, 'label'), 'other'),
      expect(text(/"other" reads as a catch-all/)).toExist(),
      expect(save).toBeEnabled(),
    )
  })
})

describe('Save', () => {
  test('is disabled while the draft is invalid and enabled once it is valid', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expect(save).toBeDisabled(),
      typeInto(name, 'Area'),
      typeInto(question, QUESTION),
      expect(save).toBeDisabled(),
      typeInto(option(1, 'label'), 'sales'),
      typeInto(option(2, 'label'), 'support'),
      expect(save).toBeEnabled(),
    )
  })

  test('saves the draft and tells the page', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      click(save),
      expect(role('button', { name: 'Saving…' })).toBeDisabled(),
      Command.resolve(
        SaveClassifier,
        Message.CompletedSaveClassifier({ classifier: stored }),
      ),
      expectOutMessage(OutMessage.Saved({ classifier: stored })),
      expect(save).toBeEnabled(),
    )
  })

  test('shows why a save failed and lets the person try again', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      click(save),
      Command.resolve(
        SaveClassifier,
        Message.FailedSaveClassifier({ reason: 'disk full' }),
      ),
      expect(text('The classifier could not be saved')).toExist(),
      expect(text('disk full')).toExist(),
      expect(save).toBeEnabled(),
    )
  })

  test('Cancel is a button that tells the parent the person gave up, and changes nothing', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      typeInto(name, 'Urgent'),
      expect(role('link', { name: 'Cancel' })).not.toExist(),
      click(cancel),
      expectOutMessage(OutMessage.Cancelled()),
      expect(name).toHaveValue('Urgent'),
    )
  })

  test('Cancel on a stored classifier does the same without starting anything', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      click(cancel),
      expectOutMessage(OutMessage.Cancelled()),
      Command.expectNone(),
    )
  })

  test('says nothing about versions for a new classifier', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      typeInto(question, 'Is message about a new customer?'),
      expect(text(/Past messages keep their old answers/)).not.toExist(),
    )
  })

  test('says saving marks earlier verdicts stale once the question of a stored classifier changes', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      expect(text(/Past messages keep their old answers/)).not.toExist(),
      typeInto(question, 'Is message about a new customer?'),
      expect(
        text(
          'You changed the question. Past messages keep their old answers until you update them from the list.',
        ),
      ).toExist(),
      typeInto(question, QUESTION),
      expect(text(/Past messages keep their old answers/)).not.toExist(),
    )
  })

  test('the note also appears when the kind of a stored classifier changes, and not for a rename', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      typeInto(name, 'Department'),
      expect(text(/Past messages keep their old answers/)).not.toExist(),
      ...selectKind(yesNoCard),
      expect(text(/Past messages keep their old answers/)).toExist(),
    )
  })
})

describe('the try-it panel', () => {
  test('starts quiet with Try off until there is a message', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      expect(text('Try it')).toExist(),
      expect(tryButton).toBeDisabled(),
      typeInto(sample, 'Quiero comprar'),
      expect(tryButton).toBeEnabled(),
      expectAll(bars).toHaveCount(0),
    )
  })

  test('Try is off while the definition is invalid', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      typeInto(sample, 'Quiero comprar'),
      expect(tryButton).toBeDisabled(),
    )
  })

  test('Try is off and the panel says why while the engine is starting or not running', () => {
    scene(
      {
        update,
        view: sceneView({ engine: EngineState.Starting() }),
      },
      given(withSample(storedModel())),
      expect(tryButton).toBeDisabled(),
      expect(text('The engine is starting.')).toExist(),
    )
    scene(
      {
        update,
        view: sceneView({
          engine: EngineState.Failed({ reason: 'no worker' }),
        }),
      },
      given(withSample(storedModel())),
      expect(tryButton).toBeDisabled(),
      expect(text('The engine is not running.')).toExist(),
    )
  })

  test('the earlier messages sit in a disclosure that opens', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      expect(selector('[inert] #classifier-sample-context')).toExist(),
      click(role('button', { name: 'Earlier messages' })),
      expect(selector('[inert] #classifier-sample-context')).not.toExist(),
      typeInto(
        role('textbox', { name: 'Earlier messages, one per line' }),
        'Lucía: hola',
      ),
      expect(
        role('textbox', { name: 'Earlier messages, one per line' }),
      ).toHaveValue('Lucía: hola'),
    )
  })

  test('shows a spinner while it runs and the result when it arrives', () => {
    scene(
      { update, view: sceneView() },
      given(withSample(storedModel())),
      click(tryButton),
      expect(role('status', { name: 'Trying' })).toExist(),
      expect(text('Reading the message…')).toExist(),
      expect(tryButton).toBeDisabled(),
      Command.resolve(
        TryClassifier,
        Message.CompletedTryClassifier({
          input,
          maybeAnswer: Option.some(answer),
        }),
      ),
      expect(text('Reading the message…')).not.toExist(),
      expect(tryButton).toBeEnabled(),
    )
  })

  test('the winning answer comes with a bar per option in the order they were written', () => {
    scene(
      { update, view: sceneView() },
      given(withTryState(storedModel(), TryState.Done({ input, answer }))),
      expect(text('sales')).toExist(),
      expect(text('70%')).toExist(),
      expectAll(bars).toHaveCount(2),
      expect(role('progressbar', { name: 'sales' })).toHaveAttr(
        'aria-valuenow',
        '70',
      ),
      expect(role('progressbar', { name: 'support' })).toHaveAttr(
        'aria-valuenow',
        '30',
      ),
      expect(text('Confidence 40%')).toExist(),
    )
  })

  test('a yes/no answer shows a yes bar and a no bar', () => {
    const yesNo = Answer.YesNo({ probability: 0.8 })

    scene(
      { update, view: sceneView() },
      given(
        withTryState(
          modifyFields(storedModel(), {
            draft: draft => ({ ...draft, kind: 'YesNo' }),
          }),
          TryState.Done({ input, answer: yesNo }),
        ),
      ),
      expect(role('progressbar', { name: 'yes' })).toHaveAttr(
        'aria-valuenow',
        '80',
      ),
      expect(role('progressbar', { name: 'no' })).toHaveAttr(
        'aria-valuenow',
        '20',
      ),
    )
  })

  test('a scale shows the expected level', () => {
    const rated = Answer.Score({
      rating: 1.4,
      label: 'mid',
      probabilities: { low: 0.1, mid: 0.6, high: 0.3 },
      confidence: 0.5,
    })

    scene(
      { update, view: sceneView() },
      given(
        withTryState(
          modifyFields(freshModel(), {
            draft: draft => ({
              ...draft,
              kind: 'Score',
              levels: [
                { label: 'low', description: '' },
                { label: 'mid', description: '' },
                { label: 'high', description: '' },
              ],
            }),
          }),
          TryState.Done({ input, answer: rated }),
        ),
      ),
      expectAll(bars).toHaveCount(3),
      expect(text('Expected level 2.4 of 3')).toExist(),
    )
  })

  test('the state the model read is behind a disclosure', () => {
    scene(
      { update, view: sceneView() },
      given(withTryState(storedModel(), TryState.Done({ input, answer }))),
      expect(selector('[inert] pre')).toExist(),
      click(role('button', { name: 'What the model read' })),
      expect(selector('[inert] pre')).not.toExist(),
      expect(selector('pre')).toContainText('Sample chat'),
      expect(selector('pre')).toContainText('Quiero comprar'),
      expect(selector('pre')).toContainText('Lucía'),
    )
  })

  test('an answer the model could not give says so and still shows what it read', () => {
    scene(
      { update, view: sceneView() },
      given(withTryState(storedModel(), TryState.Unanswered({ input }))),
      expect(text('Robotina could not answer this question')).toExist(),
      expectAll(bars).toHaveCount(0),
      expect(role('button', { name: 'What the model read' })).toExist(),
    )
  })

  test('without kev downloaded the panel links to the Models page', () => {
    scene(
      { update, view: sceneView() },
      given(withSample(storedModel())),
      click(tryButton),
      Command.resolve(
        TryClassifier,
        Message.FailedTryClassifier({
          failure: TryFailure.ModelNotDownloaded({
            modelId: DEFAULT_DECISION_MODEL_ID,
          }),
        }),
      ),
      expect(text('kev 0.6B is not downloaded')).toExist(),
      expect(role('link', { name: 'Download kev 0.6B' })).toHaveAttr(
        'href',
        MODELS_HREF,
      ),
    )
  })

  test('says the engine is not running when the try finds none', () => {
    scene(
      { update, view: sceneView() },
      given(
        withTryState(
          storedModel(),
          TryState.Failed({ failure: TryFailure.EngineUnavailable() }),
        ),
      ),
      expect(text('The engine is not running')).toExist(),
    )
  })

  test('gives the reason of any other failure', () => {
    scene(
      { update, view: sceneView() },
      given(
        withTryState(
          storedModel(),
          TryState.Failed({
            failure: TryFailure.Other({ reason: 'out of memory' }),
          }),
        ),
      ),
      expect(text('The message could not be tried')).toExist(),
      expect(text('out of memory')).toExist(),
    )
  })
})

describe('Delete', () => {
  const dialogPanel = selector('#classifier-delete-dialog-panel')
  const confirm = within(dialogPanel, role('button', { name: 'Delete' }))
  const dismiss = within(dialogPanel, role('button', { name: 'Cancel' }))

  const shown = () =>
    Command.resolve(Dialog.ShowDialog, Dialog.Message.SucceededShowDialog())
  const acquired = () =>
    Mount.resolve(
      Dialog.AcquireResources,
      Dialog.Message.SucceededAcquireResources(),
    )
  const paintedAfterOpening = () =>
    Command.resolveAll(
      [
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ],
      [
        Animation.WaitForPaint,
        Animation.Message.CompletedWaitForPaint({ generation: 1 }),
      ],
    )
  const settledAt = (generation: number) =>
    Command.resolve(
      Animation.WaitForAnimationSettled,
      Animation.Message.EndedAnimation({ generation }),
    )
  const paintedAt = (generation: number) =>
    Command.resolve(
      Animation.WaitForPaint,
      Animation.Message.CompletedWaitForPaint({ generation }),
    )
  const closed = () =>
    Command.resolve(Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog())
  const released = () => Mount.expectEnded(Dialog.AcquireResources)

  const openDialog = () =>
    [
      click(remove),
      shown(),
      acquired(),
      paintedAfterOpening(),
      settledAt(1),
    ] as const

  const closeDialog = () =>
    [paintedAt(2), settledAt(2), closed(), released()] as const

  test('is offered for a stored classifier only', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      expect(remove).toExist(),
    )
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expect(remove).not.toExist(),
    )
  })

  test('opens a dialog that says what is lost', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      expect(dialogPanel).not.toExist(),
      ...openDialog(),
      expect(dialogPanel).toExist(),
      expect(role('heading', { name: 'Delete this classifier?' })).toExist(),
      expect(
        within(dialogPanel, text(/its tests and every answer it gave/)),
      ).toExist(),
      expect(confirm).toHaveClass('text-destructive'),
      expect(dismiss).toHaveAttr('data-foldkit-dialog-initial-focus', ''),
    )
  })

  test('Cancel closes it and deletes nothing', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      ...openDialog(),
      click(dismiss),
      ...closeDialog(),
      expect(dialogPanel).not.toExist(),
      expect(remove).toBeEnabled(),
    )
  })

  test('confirming deletes the classifier and tells the page', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      ...openDialog(),
      click(confirm),
      ...closeDialog(),
      expect(role('button', { name: 'Deleting…' })).toBeDisabled(),
      Command.resolve(
        DeleteClassifier,
        Message.CompletedDeleteClassifier({ id: 'classifier-1' }),
      ),
      expectOutMessage(OutMessage.Deleted({ id: 'classifier-1' })),
    )
  })

  test('a failed delete says why and offers Delete again', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      ...openDialog(),
      click(confirm),
      ...closeDialog(),
      Command.resolve(
        DeleteClassifier,
        Message.FailedDeleteClassifier({ reason: 'disk full' }),
      ),
      expect(text('The classifier could not be deleted')).toExist(),
      expect(text('disk full')).toExist(),
      expect(remove).toBeEnabled(),
    )
  })
})

describe('the answer colours', () => {
  const dots = all.selector('[data-slot="tint-dot"]')

  const tintedBars = all.selector('li[data-tint] .bg-tint')

  const scored: Classifier = {
    ...stored,
    kind: Kind.Score({
      levels: [
        { label: 'low', maybeDescription: Option.none() },
        { label: 'mid', maybeDescription: Option.none() },
        { label: 'high', maybeDescription: Option.none() },
      ],
    }),
  }

  const hueAt = (classifier: Classifier, label: string) =>
    `${answerHue(classifier, label)}`

  /** The colour of the row at `index` of `count`, by position. */
  const rowHue = (
    classifier: Classifier,
    index: number,
    count: number,
  ): string => `${listHue(classifier.kind._tag, classifier.hue, index, count)}`

  test('a stored choice puts a dot beside each option, in the colour of its place', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      expectAll(dots).toHaveCount(2),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', rowHue(stored, 0, 2)),
      expect(nth(dots, 1)).toHaveStyle('--tint-hue', rowHue(stored, 1, 2)),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', `${stored.hue}`),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', hueAt(stored, 'sales')),
      expect(nth(dots, 1)).toHaveStyle('--tint-hue', hueAt(stored, 'support')),
    )

    expectValue(answerHue(stored, 'sales')).not.toBe(
      answerHue(stored, 'support'),
    )
  })

  test('a stored scale puts a dot beside each level, along the ramp from its hue', () => {
    scene(
      { update, view: sceneView() },
      given(init(Source.Existing({ classifier: scored }))),
      expectAll(dots).toHaveCount(3),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', rowHue(scored, 0, 3)),
      expect(nth(dots, 1)).toHaveStyle('--tint-hue', rowHue(scored, 1, 3)),
      expect(nth(dots, 2)).toHaveStyle('--tint-hue', rowHue(scored, 2, 3)),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', hueAt(scored, 'low')),
      expect(nth(dots, 1)).toHaveStyle('--tint-hue', hueAt(scored, 'mid')),
      expect(nth(dots, 2)).toHaveStyle('--tint-hue', hueAt(scored, 'high')),
    )

    expectValue(
      Array.dedupe([
        rowHue(scored, 0, 3),
        rowHue(scored, 1, 3),
        rowHue(scored, 2, 3),
      ]),
    ).toHaveLength(3)
  })

  test('a row that moves takes the colour of its new place', () => {
    scene(
      { update, view: sceneView() },
      given(init(Source.Existing({ classifier: scored }))),
      click(role('button', { name: 'Move level 1 down' })),
      expect(level(1, 'label')).toHaveValue('mid'),
      expect(level(2, 'label')).toHaveValue('low'),
      expectAll(dots).toHaveCount(3),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', rowHue(scored, 0, 3)),
      expect(nth(dots, 1)).toHaveStyle('--tint-hue', rowHue(scored, 1, 3)),
      expect(nth(dots, 2)).toHaveStyle('--tint-hue', rowHue(scored, 2, 3)),
    )

    expectValue(rowHue(scored, 0, 3)).not.toBe(rowHue(scored, 1, 3))
    expectValue(rowHue(scored, 0, 3)).toBe(`${scored.hue}`)
  })

  test('a row added to a stored classifier has its dot at once, in the colour of the next place', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      click(role('button', { name: 'Add option' })),
      expectAll(dots).toHaveCount(3),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', rowHue(stored, 0, 3)),
      expect(nth(dots, 1)).toHaveStyle('--tint-hue', rowHue(stored, 1, 3)),
      expect(nth(dots, 2)).toHaveStyle('--tint-hue', rowHue(stored, 2, 3)),
      typeInto(option(3, 'label'), 'ventas'),
      expect(option(3, 'label')).toHaveValue('ventas'),
      expectAll(dots).toHaveCount(3),
      expect(nth(dots, 2)).toHaveStyle('--tint-hue', rowHue(stored, 2, 3)),
    )

    expectValue(rowHue(stored, 2, 3)).not.toBe(rowHue(stored, 1, 3))
    expectValue(rowHue(stored, 2, 3)).not.toBe(rowHue(stored, 0, 3))
  })

  test('appending an option leaves the colours of the others as they are', () => {
    expectValue(rowHue(stored, 0, 2)).toBe(rowHue(stored, 0, 3))
    expectValue(rowHue(stored, 1, 2)).toBe(rowHue(stored, 1, 3))
  })

  test('a row whose label is emptied keeps its dot', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      expectAll(dots).toHaveCount(2),
      typeInto(option(2, 'label'), ''),
      expect(option(2, 'label')).toHaveValue(''),
      expectAll(dots).toHaveCount(2),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', rowHue(stored, 0, 2)),
      expect(nth(dots, 1)).toHaveStyle('--tint-hue', rowHue(stored, 1, 2)),
    )
  })

  test('a renamed row keeps its colour, which comes from its place', () => {
    scene(
      { update, view: sceneView() },
      given(storedModel()),
      typeInto(option(2, 'label'), 'help'),
      expect(option(2, 'label')).toHaveValue('help'),
      expectAll(dots).toHaveCount(2),
      expect(nth(dots, 0)).toHaveStyle('--tint-hue', rowHue(stored, 0, 2)),
      expect(nth(dots, 1)).toHaveStyle('--tint-hue', rowHue(stored, 1, 2)),
    )
  })

  test('a new classifier has no id yet, so no dots, even once its rows have labels', () => {
    scene(
      { update, view: sceneView() },
      given(freshModel()),
      expectAll(dots).toHaveCount(0),
      typeInto(option(1, 'label'), 'ventas'),
      expect(option(1, 'label')).toHaveValue('ventas'),
      expectAll(dots).toHaveCount(0),
    )
  })

  test('the bars of the try-it panel take the colour of their answer for a stored classifier', () => {
    scene(
      { update, view: sceneView() },
      given(withTryState(storedModel(), TryState.Done({ input, answer }))),
      expectAll(tintedBars).toHaveCount(2),
      expect(nth(all.selector('li[data-tint]'), 0)).toHaveStyle(
        '--tint-hue',
        `${answerHue(stored, 'sales')}`,
      ),
      expect(nth(all.selector('li[data-tint]'), 1)).toHaveStyle(
        '--tint-hue',
        `${answerHue(stored, 'support')}`,
      ),
    )
  })

  test('the bars of a new classifier stay as they are', () => {
    scene(
      { update, view: sceneView() },
      given(withTryState(freshModel(), TryState.Done({ input, answer }))),
      expect(role('progressbar', { name: 'sales' })).toExist(),
      expectAll(tintedBars).toHaveCount(0),
      expectAll(all.selector('li[data-tint]')).toHaveCount(0),
    )
  })
})
