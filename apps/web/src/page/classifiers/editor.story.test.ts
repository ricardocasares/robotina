import {
  Array,
  Context,
  Effect,
  Layer,
  Option,
  Ref,
  Result,
  SubscriptionRef,
} from 'effect'
import {
  Command,
  expectNoOutMessage,
  expectOutMessage,
  given,
  message,
  model,
  story,
} from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import {
  ModelCache,
  TransformersClient,
  transformersError,
} from '@robotina/ai-transformers'
import type { CachedFile } from '@robotina/ai-transformers'
import { FakeClient } from '@robotina/ai-transformers/testing'
import { Animation, Dialog, RadioGroup } from '@robotina/ui'
import { AuthStore, MessageStore } from '@robotina/whatsapp'

import { Engine } from '../../ai/engine'
import {
  ClassificationStore,
  ClassificationStoreError,
} from '../../classification/store'
import { DEFAULT_DECISION_MODEL_ID } from '../../domain/appSettings'
import type { Input as ClassificationInput } from '../../domain/classificationInput'
import { type Classifier, Kind, MAX_LEVELS } from '../../domain/classifier'
import * as ClassifierColor from '../../domain/classifierColor'
import * as ClassifierDraft from '../../domain/classifierDraft'
import { Link } from '../../domain/session'
import { Answer } from '../../domain/verdict'
import { SettingsStore } from '../../settings/store'
import { ChatStore } from '../../whatsapp/chatStore'
import { Database, type DatabaseService } from '../../whatsapp/database'
import {
  CONFIRM_DELETE_DIALOG_ID,
  DeleteClassifier,
  DeleteState,
  FieldId,
  KIND_RADIO_ID,
  Message,
  type Model,
  OutMessage,
  SaveClassifier,
  SaveState,
  Source,
  TryClassifier,
  TryFailure,
  TryState,
  init,
  maybeId,
  update,
} from './editor'

const QUESTION = 'Which part of the business is message for?'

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

const sent = (start: Model, ...messages: ReadonlyArray<Message>): Model =>
  Array.reduce(messages, start, (current, next) => update(current, next).model)

const freshModel = (): Model => init(Source.New())

const storedModel = (): Model => init(Source.Existing({ classifier: stored }))

const filledNew = (): Model =>
  sent(
    freshModel(),
    Message.UpdatedName({ value: ' Area ' }),
    Message.UpdatedQuestion({ value: QUESTION }),
    Message.UpdatedLabel({ kind: 'Choice', index: 0, value: 'sales' }),
    Message.UpdatedLabel({ kind: 'Choice', index: 1, value: 'support' }),
  )

const labelsOf = (
  current: Model,
  kind: ClassifierDraft.ListKind,
): ReadonlyArray<string> =>
  Array.map(ClassifierDraft.listOf(current.draft, kind), option => option.label)

const showDeleteDialog = Dialog.ShowDialog({
  id: CONFIRM_DELETE_DIALOG_ID,
  focusSelector: '[data-foldkit-dialog-initial-focus]',
})

const settledOpening = Command.resolveAll(
  [Dialog.ShowDialog, Dialog.Message.SucceededShowDialog()],
  [
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation: 1 }),
  ],
  [
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation: 1 }),
  ],
)

const settledClosing = Command.resolveAll(
  [
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation: 2 }),
  ],
  [
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation: 2 }),
  ],
  [Dialog.CloseDialog, Dialog.Message.CompletedCloseDialog()],
)

const openedDialog = (): Model =>
  update(storedModel(), Message.ClickedDelete()).model

const toDialog = (dialogMessage: Dialog.Message): Message =>
  Message.GotConfirmDeleteMessage({ message: dialogMessage })

describe('init', () => {
  test('a new classifier starts from the empty draft with nothing touched, saved or tried', () => {
    const initial = freshModel()

    expect(initial.draft).toEqual(ClassifierDraft.empty())
    expect(initial.touched).toEqual([])
    expect(initial.save).toEqual(SaveState.Idle())
    expect(initial.deletion).toEqual(DeleteState.Idle())
    expect(initial.tryState).toEqual(TryState.Idle())
    expect(initial.isContextOpen).toBe(false)
    expect(initial.isStateOpen).toBe(false)
    expect(initial.kindRadio.id).toBe(KIND_RADIO_ID)
    expect(initial.confirmDelete.id).toBe(CONFIRM_DELETE_DIALOG_ID)
    expect(initial.confirmDelete.isOpen).toBe(false)
    expect(maybeId(initial)).toEqual(Option.none())
  })

  test('a stored classifier starts from its draft and names its id', () => {
    const initial = storedModel()

    expect(initial.draft).toEqual(ClassifierDraft.fromClassifier(stored))
    expect(maybeId(initial)).toEqual(Option.some('classifier-1'))
  })
})

describe('editing the question', () => {
  test('UpdatedName and UpdatedQuestion change the draft and touch their field', () => {
    story(
      update,
      given(freshModel()),
      message(Message.UpdatedName({ value: 'Area' })),
      model(current => {
        expect(current.draft.name).toBe('Area')
        expect(current.touched).toEqual(['name'])
      }),
      message(Message.UpdatedQuestion({ value: QUESTION })),
      model(current => {
        expect(current.draft.question).toBe(QUESTION)
        expect(current.touched).toEqual(['name', 'question'])
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })

  test('touching a field twice lists it once', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedName({ value: 'A' }),
      Message.UpdatedName({ value: 'Ar' }),
    )

    expect(current.touched).toEqual(['name'])
  })

  test('an untouched field has no shown issue yet while its draft is invalid', () => {
    const initial = freshModel()

    expect(ClassifierDraft.isValid(initial.draft)).toBe(false)
    expect(initial.touched).toEqual([])
  })
})

describe('editing the options', () => {
  test('UpdatedLabel changes the label of a choice and touches the options', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedLabel({ kind: 'Choice', index: 1, value: 'support' }),
    )

    expect(labelsOf(current, 'Choice')).toEqual(['', 'support'])
    expect(current.touched).toEqual(['options'])
  })

  test('UpdatedLabel on a level touches the levels', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedLabel({ kind: 'Score', index: 0, value: 'low' }),
    )

    expect(labelsOf(current, 'Score')).toEqual(['low', '', ''])
    expect(current.touched).toEqual(['levels'])
  })

  test('UpdatedDescription changes the description and touches nothing', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedDescription({
        kind: 'Choice',
        index: 0,
        value: 'Wants to buy',
      }),
    )

    expect(
      Array.map(current.draft.options, option => option.description),
    ).toEqual(['Wants to buy', ''])
    expect(current.touched).toEqual([])
  })

  test('ClickedAddOption appends an empty option', () => {
    const current = sent(
      freshModel(),
      Message.ClickedAddOption({ kind: 'Choice' }),
    )

    expect(current.draft.options).toHaveLength(3)
  })

  test('ClickedAddOption stops a scale at the most levels allowed', () => {
    const current = sent(
      freshModel(),
      ...Array.makeBy(MAX_LEVELS, () =>
        Message.ClickedAddOption({ kind: 'Score' }),
      ),
    )

    expect(current.draft.levels).toHaveLength(MAX_LEVELS)
  })

  test('ClickedRemoveOption removes the option at the index', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedLabel({ kind: 'Choice', index: 0, value: 'a' }),
      Message.UpdatedLabel({ kind: 'Choice', index: 1, value: 'b' }),
      Message.ClickedAddOption({ kind: 'Choice' }),
      Message.UpdatedLabel({ kind: 'Choice', index: 2, value: 'c' }),
      Message.ClickedRemoveOption({ kind: 'Choice', index: 1 }),
    )

    expect(labelsOf(current, 'Choice')).toEqual(['a', 'c'])
  })

  test('ClickedRemoveOption never goes below the minimum', () => {
    const current = sent(
      freshModel(),
      Message.ClickedRemoveOption({ kind: 'Choice', index: 0 }),
    )

    expect(current.draft.options).toHaveLength(2)
  })

  test('ClickedMoveOption swaps a level with its neighbour and leaves an edge where it is', () => {
    const labelled = sent(
      freshModel(),
      Message.UpdatedLabel({ kind: 'Score', index: 0, value: 'low' }),
      Message.UpdatedLabel({ kind: 'Score', index: 1, value: 'mid' }),
      Message.UpdatedLabel({ kind: 'Score', index: 2, value: 'high' }),
    )

    expect(
      labelsOf(
        sent(
          labelled,
          Message.ClickedMoveOption({
            kind: 'Score',
            index: 2,
            direction: 'Up',
          }),
        ),
        'Score',
      ),
    ).toEqual(['low', 'high', 'mid'])
    expect(
      labelsOf(
        sent(
          labelled,
          Message.ClickedMoveOption({
            kind: 'Score',
            index: 0,
            direction: 'Up',
          }),
        ),
        'Score',
      ),
    ).toEqual(['low', 'mid', 'high'])
    expect(
      labelsOf(
        sent(
          labelled,
          Message.ClickedMoveOption({
            kind: 'Score',
            index: 2,
            direction: 'Down',
          }),
        ),
        'Score',
      ),
    ).toEqual(['low', 'mid', 'high'])
  })
})

describe('editing yes and no', () => {
  test('UpdatedYes and UpdatedNo change the texts and touch their fields', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedYes({ value: 'Asks for a price' }),
      Message.UpdatedNo({ value: 'Only says hello' }),
    )

    expect(current.draft.yes).toBe('Asks for a price')
    expect(current.draft.no).toBe('Only says hello')
    expect(current.touched).toEqual(['yes', 'no'])
  })
})

describe('the switches', () => {
  test('ToggledEnabled and ToggledShowsInChat set the draft', () => {
    const current = sent(
      freshModel(),
      Message.ToggledEnabled({ isEnabled: false }),
      Message.ToggledShowsInChat({ showsInChat: false }),
    )

    expect(current.draft.isEnabled).toBe(false)
    expect(current.draft.showsInChat).toBe(false)
  })
})

describe('the kind of answer', () => {
  test('SelectedKind changes the kind', () => {
    const current = sent(freshModel(), Message.SelectedKind({ kind: 'YesNo' }))

    expect(current.draft.kind).toBe('YesNo')
  })

  test("the radio's Selected OutMessage selects the kind and moves focus to its card", () => {
    story(
      update,
      given(freshModel()),
      message(
        Message.GotKindRadioMessage({
          message: RadioGroup.Message.SelectedOption({
            index: 1,
            value: 'Score',
          }),
        }),
      ),
      model(current => {
        expect(current.draft.kind).toBe('Score')
      }),
      Command.expectExact(
        RadioGroup.FocusOption({ id: KIND_RADIO_ID, index: 1 }),
      ),
      expectNoOutMessage(),
      Command.resolve(
        RadioGroup.FocusOption,
        RadioGroup.Message.CompletedFocusOption(),
      ),
    )
  })

  test('switching kinds keeps what was typed for the others', () => {
    const typed = sent(
      freshModel(),
      Message.UpdatedLabel({ kind: 'Choice', index: 0, value: 'sales' }),
      Message.UpdatedLabel({ kind: 'Score', index: 0, value: 'low' }),
      Message.UpdatedYes({ value: 'Asks for a price' }),
    )
    const roundTrip = sent(
      typed,
      Message.SelectedKind({ kind: 'Score' }),
      Message.SelectedKind({ kind: 'YesNo' }),
      Message.SelectedKind({ kind: 'Choice' }),
    )

    expect(roundTrip.draft).toEqual(typed.draft)
    expect(labelsOf(roundTrip, 'Choice')).toEqual(['sales', ''])
    expect(labelsOf(roundTrip, 'Score')).toEqual(['low', '', ''])
    expect(roundTrip.draft.yes).toBe('Asks for a price')
  })

  test('the issues follow the selected kind', () => {
    const named = sent(
      freshModel(),
      Message.UpdatedName({ value: 'Urgent' }),
      Message.UpdatedQuestion({ value: 'Does message need an answer today?' }),
    )

    expect(ClassifierDraft.isValid(named.draft)).toBe(false)
    expect(
      ClassifierDraft.isValid(
        sent(named, Message.SelectedKind({ kind: 'YesNo' })).draft,
      ),
    ).toBe(true)
  })
})

describe('cancelling', () => {
  test('ClickedCancel tells the parent the person gave up and changes nothing', () => {
    const typed = filledNew()

    story(
      update,
      given(typed),
      message(Message.ClickedCancel()),
      model(current => {
        expect(current).toEqual(typed)
      }),
      Command.expectNone(),
      expectOutMessage(OutMessage.Cancelled()),
    )
  })

  test('a stored classifier`s editor cancels the same way', () => {
    story(
      update,
      given(storedModel()),
      message(Message.ClickedCancel()),
      Command.expectNone(),
      expectOutMessage(OutMessage.Cancelled()),
    )
  })

  test('cancelling while a save is in flight still reports it', () => {
    const saving = update(filledNew(), Message.ClickedSave())

    expect(update(saving.model, Message.ClickedCancel()).outMessage).toEqual(
      OutMessage.Cancelled(),
    )
  })
})

describe('saving', () => {
  test('an invalid draft issues nothing and marks every field touched', () => {
    story(
      update,
      given(freshModel()),
      message(Message.ClickedSave()),
      model(current => {
        expect(current.touched).toEqual(FieldId.literals)
        expect(current.save).toEqual(SaveState.Idle())
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })

  test('a valid new classifier is saved and the editor reports it', () => {
    const ready = filledNew()
    const savedClassifier: Classifier = {
      ...stored,
      id: 'generated',
      version: 1,
    }

    story(
      update,
      given(ready),
      message(Message.ClickedSave()),
      model(current => {
        expect(current.save).toEqual(SaveState.Saving())
      }),
      Command.expectExact(
        SaveClassifier({ draft: ready.draft, maybeExisting: Option.none() }),
      ),
      expectNoOutMessage(),
      Command.resolve(
        SaveClassifier,
        Message.CompletedSaveClassifier({ classifier: savedClassifier }),
      ),
      model(current => {
        expect(current.save).toEqual(SaveState.Idle())
      }),
      expectOutMessage(OutMessage.Saved({ classifier: savedClassifier })),
    )
  })

  test('a stored classifier is saved over itself', () => {
    story(
      update,
      given(storedModel()),
      message(Message.ClickedSave()),
      Command.expectExact(
        SaveClassifier({
          draft: storedModel().draft,
          maybeExisting: Option.some(stored),
        }),
      ),
      Command.resolve(
        SaveClassifier,
        Message.CompletedSaveClassifier({ classifier: stored }),
      ),
      expectOutMessage(OutMessage.Saved({ classifier: stored })),
    )
  })

  test('a second click while saving issues nothing', () => {
    const saving = update(filledNew(), Message.ClickedSave())
    const again = update(saving.model, Message.ClickedSave())

    expect(saving.commands).toHaveLength(1)
    expect(again.model).toBe(saving.model)
    expect(again.commands).toBeUndefined()
  })

  test('a failure keeps the draft, says why, and a later click tries again', () => {
    const ready = filledNew()

    story(
      update,
      given(ready),
      message(Message.ClickedSave()),
      Command.resolve(
        SaveClassifier,
        Message.FailedSaveClassifier({ reason: 'disk full' }),
      ),
      model(current => {
        expect(current.save).toEqual(SaveState.Failed({ reason: 'disk full' }))
        expect(current.draft).toEqual(ready.draft)
      }),
      expectNoOutMessage(),
      message(Message.ClickedSave()),
      model(current => {
        expect(current.save).toEqual(SaveState.Saving())
      }),
      Command.expectHas(
        SaveClassifier({ draft: ready.draft, maybeExisting: Option.none() }),
      ),
      Command.resolve(
        SaveClassifier,
        Message.CompletedSaveClassifier({ classifier: stored }),
      ),
    )
  })
})

describe('deleting', () => {
  test('ClickedDelete on a stored classifier opens the confirmation and deletes nothing', () => {
    story(
      update,
      given(storedModel()),
      message(Message.ClickedDelete()),
      model(current => {
        expect(current.confirmDelete.isOpen).toBe(true)
        expect(current.deletion).toEqual(DeleteState.Idle())
      }),
      Command.expectHas(showDeleteDialog),
      expectNoOutMessage(),
      settledOpening,
    )
  })

  test('ClickedDelete on a new classifier does nothing', () => {
    story(
      update,
      given(freshModel()),
      message(Message.ClickedDelete()),
      model(current => {
        expect(current.confirmDelete.isOpen).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test("the dialog's own Messages are folded into it, from opening to closing", () => {
    story(
      update,
      given(storedModel()),
      message(toDialog(Dialog.Message.RequestedOpen())),
      model(current => {
        expect(current.confirmDelete.isOpen).toBe(true)
      }),
      settledOpening,
      message(toDialog(Dialog.Message.RequestedClose())),
      model(current => {
        expect(current.confirmDelete.isOpen).toBe(false)
        expect(current.deletion).toEqual(DeleteState.Idle())
      }),
      expectNoOutMessage(),
      settledClosing,
    )
  })

  test('ClickedConfirmDelete closes the dialog, starts deleting and issues the Command', () => {
    story(
      update,
      given(openedDialog()),
      message(Message.ClickedConfirmDelete()),
      model(current => {
        expect(current.confirmDelete.isOpen).toBe(false)
        expect(current.deletion).toEqual(DeleteState.Deleting())
      }),
      Command.expectHas(DeleteClassifier({ id: 'classifier-1' })),
      expectNoOutMessage(),
      settledClosing,
      Command.resolve(
        DeleteClassifier,
        Message.CompletedDeleteClassifier({ id: 'classifier-1' }),
      ),
      model(current => {
        expect(current.deletion).toEqual(DeleteState.Idle())
      }),
      expectOutMessage(OutMessage.Deleted({ id: 'classifier-1' })),
    )
  })

  test('a failed delete keeps the editor and says why', () => {
    story(
      update,
      given(openedDialog()),
      message(Message.ClickedConfirmDelete()),
      settledClosing,
      Command.resolve(
        DeleteClassifier,
        Message.FailedDeleteClassifier({ reason: 'disk full' }),
      ),
      model(current => {
        expect(current.deletion).toEqual(
          DeleteState.Failed({ reason: 'disk full' }),
        )
      }),
      expectNoOutMessage(),
    )
  })

  test('opening the dialog again clears an earlier delete failure', () => {
    const failed = modifyFields(storedModel(), {
      deletion: () => DeleteState.Failed({ reason: 'disk full' }),
    })

    story(
      update,
      given(failed),
      message(Message.ClickedDelete()),
      model(current => {
        expect(current.deletion).toEqual(DeleteState.Idle())
      }),
      settledOpening,
    )
  })
})

describe('trying', () => {
  const sampleText = 'Hola, ¿tienen turno para mañana?'

  const withSample = (start: Model): Model =>
    sent(start, Message.UpdatedSampleText({ value: sampleText }))

  const tried = (): Model => withSample(filledNew())

  const answer = Answer.Choice({
    label: 'sales',
    probabilities: { sales: 0.7, support: 0.3 },
    confidence: 0.4,
  })

  const input: ClassificationInput = {
    chat: { name: 'Sample chat', kind: 'Person' },
    earlier: [],
    message: { from: 'Contact', text: sampleText, sentAt: '2026-11-03 10:00' },
  }

  test('the sample text and context are stored as typed', () => {
    const current = sent(
      freshModel(),
      Message.UpdatedSampleText({ value: sampleText }),
      Message.UpdatedSampleContext({ value: 'Lucía: hola' }),
      Message.ToggledContext({ isOpen: true }),
      Message.ToggledState({ isOpen: true }),
    )

    expect(current.sample).toEqual({
      text: sampleText,
      context: 'Lucía: hola',
    })
    expect(current.isContextOpen).toBe(true)
    expect(current.isStateOpen).toBe(true)
  })

  test('ClickedTry without a sample issues nothing', () => {
    story(
      update,
      given(filledNew()),
      message(Message.ClickedTry()),
      model(current => {
        expect(current.tryState).toEqual(TryState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('ClickedTry with a blank sample issues nothing', () => {
    story(
      update,
      given(sent(filledNew(), Message.UpdatedSampleText({ value: '   ' }))),
      message(Message.ClickedTry()),
      Command.expectNone(),
    )
  })

  test('ClickedTry on an invalid draft issues nothing', () => {
    story(
      update,
      given(withSample(freshModel())),
      message(Message.ClickedTry()),
      model(current => {
        expect(current.tryState).toEqual(TryState.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('ClickedTry runs the unsaved draft against the sample', () => {
    const ready = tried()

    story(
      update,
      given(ready),
      message(Message.ClickedTry()),
      model(current => {
        expect(current.tryState).toEqual(TryState.Running())
      }),
      Command.expectExact(
        TryClassifier({ draft: ready.draft, sample: ready.sample }),
      ),
      expectNoOutMessage(),
      Command.resolve(
        TryClassifier,
        Message.CompletedTryClassifier({
          input,
          maybeAnswer: Option.some(answer),
        }),
      ),
      model(current => {
        expect(current.tryState).toEqual(TryState.Done({ input, answer }))
      }),
    )
  })

  test('ClickedTry while running issues nothing more', () => {
    const running = update(tried(), Message.ClickedTry())
    const again = update(running.model, Message.ClickedTry())

    expect(running.commands).toHaveLength(1)
    expect(again.model).toBe(running.model)
    expect(again.commands).toBeUndefined()
  })

  test('a model that cannot answer leaves the state it read', () => {
    story(
      update,
      given(tried()),
      message(Message.ClickedTry()),
      Command.resolve(
        TryClassifier,
        Message.CompletedTryClassifier({ input, maybeAnswer: Option.none() }),
      ),
      model(current => {
        expect(current.tryState).toEqual(TryState.Unanswered({ input }))
      }),
    )
  })

  test.each([
    [TryFailure.ModelNotDownloaded({ modelId: DEFAULT_DECISION_MODEL_ID })],
    [TryFailure.EngineUnavailable()],
    [TryFailure.Other({ reason: 'out of memory' })],
  ])('a failed try keeps the failure: %j', failure => {
    story(
      update,
      given(tried()),
      message(Message.ClickedTry()),
      Command.resolve(TryClassifier, Message.FailedTryClassifier({ failure })),
      model(current => {
        expect(current.tryState).toEqual(TryState.Failed({ failure }))
      }),
    )
  })

  test('editing the draft keeps the last result on show while the person tunes it', () => {
    const done = modifyFields(tried(), {
      tryState: () => TryState.Done({ input, answer }),
    })
    const edited = sent(
      done,
      Message.UpdatedDescription({ kind: 'Choice', index: 0, value: 'Buys' }),
    )

    expect(edited.tryState).toEqual(TryState.Done({ input, answer }))
  })
})

// COMMANDS

const makeDatabase = Effect.gen(function* () {
  const context = yield* Layer.build(
    Layer.mergeAll(
      AuthStore.layerMemory,
      MessageStore.layerMemory,
      ChatStore.layerMemory,
      ClassificationStore.layerMemory,
      SettingsStore.layerMemory,
    ),
  )

  return {
    auth: Context.get(context, AuthStore),
    messages: Context.get(context, MessageStore),
    chats: Context.get(context, ChatStore),
    classification: Context.get(context, ClassificationStore),
    settings: Context.get(context, SettingsStore),
    link: Link.Unlinked(),
  }
})

type TestDatabase = Effect.Success<typeof makeDatabase>

const withDatabase = <A>(
  effect: Effect.Effect<A, never, DatabaseService>,
  database: TestDatabase,
) =>
  effect.pipe(
    Effect.provideService(Database._tag, Ref.makeUnsafe(Option.some(database))),
  )

const withFailingStore = (
  database: TestDatabase,
  reason: string,
): TestDatabase => ({
  ...database,
  classification: {
    ...database.classification,
    saveClassifier: () => Effect.fail(new ClassificationStoreError({ reason })),
    deleteClassifier: () =>
      Effect.fail(new ClassificationStoreError({ reason })),
  },
})

const NOT_OPEN = 'The database is not open yet.'

describe('SaveClassifier', () => {
  const run = (current: Model, held: ReadonlyArray<Classifier> = []) =>
    Effect.gen(function* () {
      const database = yield* makeDatabase
      yield* database.classification.saveClassifiers(held)
      const result = yield* withDatabase(
        SaveClassifier({
          draft: current.draft,
          maybeExisting: Source.matchOrElse<Option.Option<Classifier>>(
            current.source,
            { Existing: ({ classifier }) => Option.some(classifier) },
            () => Option.none(),
          ),
        }).effect,
        database,
      )
      const classifiers = yield* SubscriptionRef.get(
        database.classification.classifiers,
      )

      return { result, classifiers }
    }).pipe(Effect.scoped, Effect.runPromise)

  test('saves a new classifier under a fresh id, trimmed, at version 1', async () => {
    const { result, classifiers } = await run(filledNew())

    expect(result._tag).toBe('CompletedSaveClassifier')
    expect(classifiers).toHaveLength(1)
    const [saved] = classifiers
    expect(saved?.id).not.toBe('')
    expect(saved?.name).toBe('Area')
    expect(saved?.version).toBe(1)
    expect(result).toEqual(
      Message.CompletedSaveClassifier({
        classifier: Option.getOrThrow(Array.head(classifiers)),
      }),
    )
  })

  test('keeps the id of a stored classifier and bumps its version when the question changes', async () => {
    const changed = sent(
      storedModel(),
      Message.UpdatedQuestion({ value: 'Is message about a new customer?' }),
    )
    const { classifiers } = await run(changed)

    expect(classifiers).toHaveLength(1)
    expect(classifiers[0]?.id).toBe('classifier-1')
    expect(classifiers[0]?.version).toBe(3)
  })

  test('keeps the version when only the name changes', async () => {
    const renamed = sent(
      storedModel(),
      Message.UpdatedName({ value: 'Department' }),
    )
    const { classifiers } = await run(renamed)

    expect(classifiers[0]?.name).toBe('Department')
    expect(classifiers[0]?.version).toBe(2)
  })

  test('picks the hue of a new classifier away from the hues stored', async () => {
    const held: ReadonlyArray<Classifier> = [
      { ...stored, id: 'held-1', hue: 100 },
      { ...stored, id: 'held-2', hue: 250 },
    ]
    const { result, classifiers } = await run(filledNew(), held)
    const saved = Option.getOrThrow(
      Array.findFirst(
        classifiers,
        ({ id }) => id !== 'held-1' && id !== 'held-2',
      ),
    )

    expect(classifiers).toHaveLength(3)
    expect(saved.hue).toBe(ClassifierColor.pick(saved.id, [100, 250]))
    Array.forEach([100, 250], hue =>
      expect(Math.abs(saved.hue - hue)).toBeGreaterThanOrEqual(15),
    )
    expect(saved.hue >= 5 && saved.hue <= 44).toBe(false)
    expect(Object.keys(saved)).not.toContain('answerHues')
    expect(result).toEqual(
      Message.CompletedSaveClassifier({ classifier: saved }),
    )
  })

  test('keeps the hue of a stored classifier when it is edited, whatever the others hold', async () => {
    const changed = sent(
      storedModel(),
      Message.UpdatedQuestion({ value: 'Is message about a new customer?' }),
    )
    const { classifiers } = await run(changed, [
      { ...stored, hue: 123 },
      { ...stored, id: 'held-1', hue: 300 },
    ])
    const saved = Option.getOrThrow(
      Array.findFirst(classifiers, ({ id }) => id === stored.id),
    )

    expect(saved.version).toBe(3)
    expect(saved.hue).toBe(stored.hue)
  })

  test('keeps the hue of a stored classifier when only its name changes', async () => {
    const renamed = sent(
      storedModel(),
      Message.UpdatedName({ value: 'Department' }),
    )
    const { classifiers } = await run(renamed, [stored])

    expect(classifiers[0]?.hue).toBe(stored.hue)
    expect(classifiers[0]?.version).toBe(stored.version)
  })

  test('says the database is not open without one', async () => {
    const result = await Effect.runPromise(
      SaveClassifier({
        draft: filledNew().draft,
        maybeExisting: Option.none(),
      }).effect.pipe(
        Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
      ),
    )

    expect(result).toEqual(Message.FailedSaveClassifier({ reason: NOT_OPEN }))
  })

  test('fails with the reason the store gives', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* withDatabase(
          SaveClassifier({
            draft: filledNew().draft,
            maybeExisting: Option.none(),
          }).effect,
          withFailingStore(database, 'disk full'),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedSaveClassifier({ reason: 'disk full' }),
    )
  })
})

describe('DeleteClassifier', () => {
  test('forgets the classifier', async () => {
    const { result, classifiers } = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.classification.saveClassifier(stored)
        const deleted = yield* withDatabase(
          DeleteClassifier({ id: 'classifier-1' }).effect,
          database,
        )
        const remaining = yield* SubscriptionRef.get(
          database.classification.classifiers,
        )

        return { result: deleted, classifiers: remaining }
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.CompletedDeleteClassifier({ id: 'classifier-1' }),
    )
    expect(classifiers).toEqual([])
  })

  test('says the database is not open without one', async () => {
    const result = await Effect.runPromise(
      DeleteClassifier({ id: 'classifier-1' }).effect.pipe(
        Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
      ),
    )

    expect(result).toEqual(Message.FailedDeleteClassifier({ reason: NOT_OPEN }))
  })

  test('fails with the reason the store gives', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* withDatabase(
          DeleteClassifier({ id: 'classifier-1' }).effect,
          withFailingStore(database, 'disk full'),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedDeleteClassifier({ reason: 'disk full' }),
    )
  })
})

describe('TryClassifier', () => {
  const MODEL_FILE = 'onnx/model_q4f16.onnx'

  const kevFile: CachedFile = {
    modelId: DEFAULT_DECISION_MODEL_ID,
    url: `https://huggingface.co/${DEFAULT_DECISION_MODEL_ID}/resolve/main/${MODEL_FILE}`,
    file: MODEL_FILE,
    size: 1_000,
  }

  const makeEngine = (
    script: Partial<FakeClient.Script>,
    cached: ReadonlyArray<CachedFile>,
  ) =>
    Effect.gen(function* () {
      const fake = yield* FakeClient.make({
        generate: () => [],
        cached,
        ...script,
      })
      const context = yield* Layer.build(
        ModelCache.layer.pipe(
          Layer.provide(Layer.succeed(TransformersClient, fake.client)),
        ),
      )
      const engine: Engine = {
        client: fake.client,
        cache: Context.get(context, ModelCache),
        runtime: FakeClient.defaultRuntime,
      }

      return { fake, engine }
    })

  const yesNoDraft = (): Model =>
    sent(
      freshModel(),
      Message.SelectedKind({ kind: 'YesNo' }),
      Message.UpdatedName({ value: 'Urgent' }),
      Message.UpdatedQuestion({ value: 'Does message need an answer today?' }),
      Message.UpdatedSampleText({ value: 'Necesito una respuesta hoy' }),
      Message.UpdatedSampleContext({ value: 'Lucía: hola\nYou: buenas' }),
    )

  const runTry = (current: Model, maybeEngine: Option.Option<Engine>) =>
    makeDatabase.pipe(
      Effect.flatMap(database =>
        withDatabase(
          TryClassifier({
            draft: current.draft,
            sample: current.sample,
          }).effect.pipe(
            Effect.provideService(Engine._tag, Ref.makeUnsafe(maybeEngine)),
          ),
          database,
        ),
      ),
    )

  test('says the engine is not running when there is none', async () => {
    const result = await Effect.runPromise(
      runTry(yesNoDraft(), Option.none()).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedTryClassifier({
        failure: TryFailure.EngineUnavailable(),
      }),
    )
  })

  test('says kev is not downloaded when its files are not cached', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine } = yield* makeEngine({}, [])

        return yield* runTry(yesNoDraft(), Option.some(engine))
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedTryClassifier({
        failure: TryFailure.ModelNotDownloaded({
          modelId: DEFAULT_DECISION_MODEL_ID,
        }),
      }),
    )
  })

  test('scores the unsaved draft and returns the state the model read', async () => {
    const { result, requests } = await Effect.runPromise(
      Effect.gen(function* () {
        const { fake, engine } = yield* makeEngine(
          {
            decide: () => ({
              probabilities: [[0.25, 0.75]],
              inputTokens: 10,
              stateTokens: 8,
              stateTruncated: false,
            }),
          },
          [kevFile],
        )
        const outcome = yield* runTry(yesNoDraft(), Option.some(engine))
        const recorded = yield* Ref.get(fake.requests)

        return { result: outcome, requests: recorded }
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedTryClassifier')
    if (result._tag !== 'CompletedTryClassifier') {
      return
    }
    expect(result.maybeAnswer).toEqual(
      Option.some(Answer.YesNo({ probability: 0.75 })),
    )
    expect(result.input.message.text).toBe('Necesito una respuesta hoy')
    expect(result.input.earlier).toEqual([
      { from: 'Lucía', text: 'hola' },
      { from: 'You', text: 'buenas' },
    ])
    expect(result.input.message.sentAt).toMatch(/\S \S/)
    const decides = Array.filterMap(requests, request =>
      request._tag === 'Decide'
        ? Result.succeed(request.request)
        : Result.failVoid,
    )
    expect(decides).toHaveLength(1)
    expect(decides[0]?.questions).toHaveLength(1)
  })

  test('fails with the reason the model gives', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { engine } = yield* makeEngine(
          {
            decide: () =>
              transformersError('UnsupportedInput', { detail: 'too long' }),
          },
          [kevFile],
        )

        return yield* runTry(yesNoDraft(), Option.some(engine))
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('FailedTryClassifier')
    expect(
      result._tag === 'FailedTryClassifier' ? result.failure._tag : '',
    ).toBe('Other')
  })
})
