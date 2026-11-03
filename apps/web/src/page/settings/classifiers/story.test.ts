import {
  Context,
  Effect,
  Layer,
  Option,
  Record,
  Ref,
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

import { ModelCache, TransformersClient } from '@robotina/ai-transformers'
import type { CachedFile } from '@robotina/ai-transformers'
import { FakeClient } from '@robotina/ai-transformers/testing'
import { Tabs } from '@robotina/ui'
import { AuthStore, MessageStore } from '@robotina/whatsapp'

import { Engine } from '../../../ai/engine'
import {
  ClassificationStore,
  ClassificationStoreError,
} from '../../../classification/store'
import {
  type AppSettings,
  DEFAULTS,
  withBusinessDescription,
  withDecisionModel,
} from '../../../domain/appSettings'
import { type Classifier, Kind } from '../../../domain/classifier'
import { Link } from '../../../domain/session'
import { settingsClassifiersRouter } from '../../../route'
import { SettingsStore } from '../../../settings/store'
import { ChatStore } from '../../../whatsapp/chatStore'
import { Database } from '../../../whatsapp/database'
import * as Editor from './editor'
import {
  CheckDecisionModels,
  LoadClassifiers,
  LoadSettings,
  Loaded,
  Message,
  type Model,
  Notice,
  OutMessage,
  RequeueStale,
  SaveSettings,
  SettingsSave,
  Target,
  UpdateClassifier,
  classifiersOf,
  enterRoute,
  init,
  isDescriptionDirty,
  refresh,
  update,
} from './page'
import * as Tests from './tests'

const option = (label: string) => ({
  label,
  maybeDescription: Option.none<string>(),
})

const area: Classifier = {
  id: 'area',
  name: 'Área',
  question: 'Which part of the business is message for?',
  kind: Kind.Choice({ options: [option('ventas'), option('soporte')] }),
  isEnabled: true,
  showsInChat: true,
  version: 2,
  updatedAt: 1_700_000_000,
}

const urgent: Classifier = {
  id: 'urgent',
  name: 'Urgente',
  question: 'Does message need a person to answer today?',
  kind: Kind.YesNo({ maybeYes: Option.none(), maybeNo: Option.none() }),
  isEnabled: false,
  showsInChat: false,
  version: 1,
  updatedAt: 1_700_000_100,
}

const LIST_HREF = '/settings/classifiers'

const withLoaded = (
  classifiers: ReadonlyArray<Classifier>,
  staleCounts: Readonly<Record<string, number>> = {},
): Model =>
  modifyFields(init(), {
    loaded: () => Loaded.Loaded({ classifiers, staleCounts }),
  })

const withBusy = (current: Model, id: string): Model =>
  modifyFields(current, { busy: () => [id] })

const editorMessage = (value: string): Message =>
  Message.GotEditorMessage({ message: Editor.Message.UpdatedName({ value }) })

const nameInEditor = (current: Model): Option.Option<string> =>
  Option.map(current.maybeEditor, editor => editor.draft.name)

const idInEditor = (current: Model): Option.Option<string> =>
  Option.flatMap(current.maybeEditor, Editor.maybeId)

const enabledOf = (current: Model, id: string): Option.Option<boolean> =>
  Option.map(
    Option.fromNullishOr(
      classifiersOf(current).find(classifier => classifier.id === id),
    ),
    classifier => classifier.isEnabled,
  )

describe('init', () => {
  test('has read nothing, targets nothing and has nothing in flight', () => {
    const initial = init()

    expect(initial.loaded).toEqual(Loaded.Idle())
    expect(initial.maybeTarget).toEqual(Option.none())
    expect(initial.maybeEditor).toEqual(Option.none())
    expect(initial.busy).toEqual([])
    expect(initial.maybeNotice).toEqual(Option.none())
    expect(classifiersOf(initial)).toEqual([])
  })
})

describe('entering the section', () => {
  test('the list route reads the list and targets nothing', () => {
    const entered = enterRoute(init(), { _tag: 'SettingsClassifiers' })

    expect(entered.model.loaded).toEqual(Loaded.Loading())
    expect(entered.model.maybeTarget).toEqual(Option.none())
    expect(entered.model.maybeEditor).toEqual(Option.none())
    expect(entered.commands?.map(({ name }) => name)).toEqual([
      'LoadClassifiers',
      'LoadSettings',
      'CheckDecisionModels',
    ])
  })

  test('the new route opens an editor for a fresh classifier at once', () => {
    const entered = enterRoute(init(), { _tag: 'SettingsClassifierNew' })

    expect(entered.model.maybeTarget).toEqual(Option.some(Target.New()))
    expect(Option.isSome(entered.model.maybeEditor)).toBe(true)
    expect(idInEditor(entered.model)).toEqual(Option.none())
  })

  test('an existing route waits for the list before it opens the editor', () => {
    story(
      update,
      given(
        enterRoute(init(), { _tag: 'SettingsClassifier', id: 'area' }).model,
      ),
      model(current => {
        expect(current.maybeTarget).toEqual(
          Option.some(Target.Existing({ id: 'area', tab: 'Define' })),
        )
        expect(current.maybeEditor).toEqual(Option.none())
        expect(current.loaded).toEqual(Loaded.Loading())
      }),
      message(
        Message.CompletedLoadClassifiers({
          classifiers: [area, urgent],
          staleCounts: {},
          tests: [],
        }),
      ),
      model(current => {
        expect(idInEditor(current)).toEqual(Option.some('area'))
        expect(nameInEditor(current)).toEqual(Option.some('Área'))
      }),
    )
  })

  test('an existing route opens the editor at once when the list is already loaded', () => {
    const entered = enterRoute(withLoaded([area, urgent]), {
      _tag: 'SettingsClassifier',
      id: 'urgent',
    })

    expect(idInEditor(entered.model)).toEqual(Option.some('urgent'))
    expect(entered.model.loaded._tag).toBe('Loaded')
    expect(entered.commands?.map(({ name }) => name)).toEqual([
      'LoadClassifiers',
    ])
  })

  test('an id the list does not hold leaves the editor closed', () => {
    story(
      update,
      given(
        enterRoute(init(), { _tag: 'SettingsClassifier', id: 'gone' }).model,
      ),
      message(
        Message.CompletedLoadClassifiers({
          classifiers: [area],
          staleCounts: {},
          tests: [],
        }),
      ),
      model(current => {
        expect(current.maybeEditor).toEqual(Option.none())
        expect(current.loaded._tag).toBe('Loaded')
      }),
    )
  })

  test('the list route closes an open editor', () => {
    const opened = enterRoute(withLoaded([area]), {
      _tag: 'SettingsClassifier',
      id: 'area',
    })
    const closed = enterRoute(opened.model, { _tag: 'SettingsClassifiers' })

    expect(Option.isSome(opened.model.maybeEditor)).toBe(true)
    expect(closed.model.maybeEditor).toEqual(Option.none())
    expect(closed.model.maybeTarget).toEqual(Option.none())
  })

  test('going from one classifier to another builds the editor of the other', () => {
    const first = enterRoute(withLoaded([area, urgent]), {
      _tag: 'SettingsClassifier',
      id: 'area',
    })
    const second = enterRoute(first.model, {
      _tag: 'SettingsClassifier',
      id: 'urgent',
    })

    expect(idInEditor(second.model)).toEqual(Option.some('urgent'))
  })

  test('entering the same classifier again keeps the open editor and its edits', () => {
    story(
      update,
      given(
        enterRoute(withLoaded([area]), {
          _tag: 'SettingsClassifier',
          id: 'area',
        }).model,
      ),
      message(editorMessage('Mi área')),
      model(current => {
        const reentered = enterRoute(current, {
          _tag: 'SettingsClassifier',
          id: 'area',
        })

        expect(nameInEditor(reentered.model)).toEqual(Option.some('Mi área'))
      }),
    )
  })

  test('the new route keeps an open editor for a fresh classifier and its edits', () => {
    story(
      update,
      given(enterRoute(init(), { _tag: 'SettingsClassifierNew' }).model),
      message(editorMessage('Borrador')),
      model(current => {
        const reentered = enterRoute(current, { _tag: 'SettingsClassifierNew' })

        expect(nameInEditor(reentered.model)).toEqual(Option.some('Borrador'))
      }),
    )
  })

  test('refresh reads again and keeps what is loaded on show', () => {
    const refreshed = refresh(withLoaded([area]))

    expect(refreshed.model.loaded._tag).toBe('Loaded')
    expect(refreshed.commands?.map(({ name }) => name)).toEqual([
      'LoadClassifiers',
      'LoadSettings',
      'CheckDecisionModels',
    ])
    expect(refresh(init()).model.loaded).toEqual(Loaded.Loading())
  })

  test('an editor route reads the list but not the settings', () => {
    const entered = enterRoute(init(), { _tag: 'SettingsClassifierNew' })

    expect(entered.commands?.map(({ name }) => name)).toEqual([
      'LoadClassifiers',
    ])
    expect(refresh(entered.model).commands?.map(({ name }) => name)).toEqual([
      'LoadClassifiers',
    ])
  })
})

describe('reading the list', () => {
  test('CompletedLoadClassifiers holds the classifiers and the stale counts', () => {
    story(
      update,
      given(init()),
      message(
        Message.CompletedLoadClassifiers({
          classifiers: [area, urgent],
          staleCounts: { area: 312 },
          tests: [],
        }),
      ),
      model(current => {
        expect(current.loaded).toEqual(
          Loaded.Loaded({
            classifiers: [area, urgent],
            staleCounts: { area: 312 },
          }),
        )
        expect(classifiersOf(current)).toEqual([area, urgent])
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })

  test('FailedLoadClassifiers keeps the reason', () => {
    story(
      update,
      given(modifyFields(init(), { loaded: () => Loaded.Loading() })),
      message(Message.FailedLoadClassifiers({ reason: 'disk full' })),
      model(current => {
        expect(current.loaded).toEqual(Loaded.Failed({ reason: 'disk full' }))
        expect(classifiersOf(current)).toEqual([])
      }),
    )
  })

  test('ClickedRetryLoad shows loading and reads again', () => {
    story(
      update,
      given(
        modifyFields(init(), { loaded: () => Loaded.Failed({ reason: 'x' }) }),
      ),
      message(Message.ClickedRetryLoad()),
      model(current => {
        expect(current.loaded).toEqual(Loaded.Loading())
      }),
      Command.expectExact(LoadClassifiers()),
      Command.resolve(
        LoadClassifiers,
        Message.CompletedLoadClassifiers({
          classifiers: [area],
          staleCounts: {},
          tests: [],
        }),
      ),
      model(current => {
        expect(classifiersOf(current)).toEqual([area])
      }),
    )
  })

  test('a reload never discards an open editor for the same target', () => {
    story(
      update,
      given(
        enterRoute(withLoaded([area]), {
          _tag: 'SettingsClassifier',
          id: 'area',
        }).model,
      ),
      message(editorMessage('Mi área')),
      message(
        Message.CompletedLoadClassifiers({
          classifiers: [
            modifyFields(area, { name: () => 'Área (otra pestaña)' }),
          ],
          staleCounts: { area: 4 },
          tests: [],
        }),
      ),
      model(current => {
        expect(nameInEditor(current)).toEqual(Option.some('Mi área'))
        expect(classifiersOf(current).map(({ name }) => name)).toEqual([
          'Área (otra pestaña)',
        ])
      }),
    )
  })

  test('a reload keeps the open editor for a fresh classifier', () => {
    story(
      update,
      given(enterRoute(init(), { _tag: 'SettingsClassifierNew' }).model),
      message(editorMessage('Borrador')),
      message(
        Message.CompletedLoadClassifiers({
          classifiers: [area],
          staleCounts: {},
          tests: [],
        }),
      ),
      model(current => {
        expect(nameInEditor(current)).toEqual(Option.some('Borrador'))
        expect(idInEditor(current)).toEqual(Option.none())
      }),
    )
  })

  test('a reload closes nothing when no classifier is targeted', () => {
    story(
      update,
      given(init()),
      message(
        Message.CompletedLoadClassifiers({
          classifiers: [area],
          staleCounts: {},
          tests: [],
        }),
      ),
      model(current => {
        expect(current.maybeEditor).toEqual(Option.none())
      }),
    )
  })
})

describe('the enable toggle', () => {
  test('ToggledEnabled updates the classifier at once and saves it', () => {
    story(
      update,
      given(withLoaded([area, urgent])),
      message(Message.ToggledEnabled({ id: 'area', isEnabled: false })),
      model(current => {
        expect(enabledOf(current, 'area')).toEqual(Option.some(false))
        expect(enabledOf(current, 'urgent')).toEqual(Option.some(false))
        expect(current.busy).toEqual(['area'])
      }),
      Command.expectExact(
        UpdateClassifier({
          classifier: modifyFields(area, { isEnabled: () => false }),
        }),
      ),
      expectNoOutMessage(),
      Command.resolve(
        UpdateClassifier,
        Message.CompletedUpdateClassifier({
          classifier: modifyFields(area, { isEnabled: () => false }),
        }),
      ),
      model(current => {
        expect(current.busy).toEqual([])
        expect(enabledOf(current, 'area')).toEqual(Option.some(false))
        expect(current.maybeNotice).toEqual(Option.none())
      }),
    )
  })

  test('ToggledEnabled never bumps the version', () => {
    story(
      update,
      given(withLoaded([urgent])),
      message(Message.ToggledEnabled({ id: 'urgent', isEnabled: true })),
      model(current => {
        expect(classifiersOf(current).map(({ version }) => version)).toEqual([
          urgent.version,
        ])
      }),
      Command.expectExact(
        UpdateClassifier({
          classifier: modifyFields(urgent, { isEnabled: () => true }),
        }),
      ),
      Command.resolve(
        UpdateClassifier,
        Message.CompletedUpdateClassifier({
          classifier: modifyFields(urgent, { isEnabled: () => true }),
        }),
      ),
    )
  })

  test('a failed save restores the previous value, frees the classifier and shows a notice', () => {
    story(
      update,
      given(withLoaded([area])),
      message(Message.ToggledEnabled({ id: 'area', isEnabled: false })),
      Command.resolve(
        UpdateClassifier,
        Message.FailedUpdateClassifier({ id: 'area', reason: 'disk full' }),
      ),
      model(current => {
        expect(enabledOf(current, 'area')).toEqual(Option.some(true))
        expect(current.busy).toEqual([])
        expect(current.maybeNotice).toEqual(
          Option.some(
            Notice.Failed({ reason: 'Could not update Área. disk full' }),
          ),
        )
      }),
    )
  })

  test('a toggle while the classifier is busy does nothing', () => {
    story(
      update,
      given(withBusy(withLoaded([area]), 'area')),
      message(Message.ToggledEnabled({ id: 'area', isEnabled: false })),
      model(current => {
        expect(enabledOf(current, 'area')).toEqual(Option.some(true))
      }),
      Command.expectNone(),
    )
  })

  test('a toggle to the value it already has does nothing', () => {
    story(
      update,
      given(withLoaded([area])),
      message(Message.ToggledEnabled({ id: 'area', isEnabled: true })),
      model(current => {
        expect(current.busy).toEqual([])
      }),
      Command.expectNone(),
    )
  })

  test('a toggle of a classifier the list does not hold does nothing', () => {
    story(
      update,
      given(withLoaded([area])),
      message(Message.ToggledEnabled({ id: 'gone', isEnabled: false })),
      model(current => {
        expect(current.busy).toEqual([])
      }),
      Command.expectNone(),
    )
  })

  test('a toggle while another classifier is busy goes through', () => {
    const toggled = modifyFields(urgent, { isEnabled: () => true })

    story(
      update,
      given(withBusy(withLoaded([area, urgent]), 'area')),
      message(Message.ToggledEnabled({ id: 'urgent', isEnabled: true })),
      model(current => {
        expect(current.busy).toEqual(['area', 'urgent'])
        expect(enabledOf(current, 'urgent')).toEqual(Option.some(true))
      }),
      Command.expectExact(UpdateClassifier({ classifier: toggled })),
      Command.resolve(
        UpdateClassifier,
        Message.CompletedUpdateClassifier({ classifier: toggled }),
      ),
      model(current => {
        expect(current.busy).toEqual(['area'])
      }),
    )
  })
})

describe('the re-run', () => {
  const stale = withLoaded([area, urgent], { area: 312 })

  test('ClickedRerun marks the classifier busy and requeues its stale verdicts', () => {
    story(
      update,
      given(stale),
      message(Message.ClickedRerun({ id: 'area' })),
      model(current => {
        expect(current.busy).toEqual(['area'])
      }),
      Command.expectExact(RequeueStale({ id: 'area' })),
      expectNoOutMessage(),
      Command.resolve(
        RequeueStale,
        Message.CompletedRequeueStale({ id: 'area', count: 312 }),
      ),
      model(current => {
        expect(current.busy).toEqual([])
        expect(current.maybeNotice).toEqual(
          Option.some(Notice.Queued({ id: 'area', count: 312 })),
        )
        expect(
          Loaded.matchOrElse<Record<string, number>>(
            current.loaded,
            { Loaded: ({ staleCounts }) => staleCounts },
            () => ({}),
          ),
        ).toEqual({})
      }),
    )
  })

  test('CompletedRequeueStale leaves the other counts alone', () => {
    story(
      update,
      given(
        withBusy(withLoaded([area, urgent], { area: 3, urgent: 5 }), 'area'),
      ),
      message(Message.CompletedRequeueStale({ id: 'area', count: 3 })),
      model(current => {
        expect(
          Loaded.matchOrElse<Record<string, number>>(
            current.loaded,
            { Loaded: ({ staleCounts }) => staleCounts },
            () => ({}),
          ),
        ).toEqual({ urgent: 5 })
      }),
    )
  })

  test('FailedRequeueStale frees the classifier and shows a notice', () => {
    story(
      update,
      given(stale),
      message(Message.ClickedRerun({ id: 'area' })),
      Command.resolve(
        RequeueStale,
        Message.FailedRequeueStale({ id: 'area', reason: 'disk full' }),
      ),
      model(current => {
        expect(current.busy).toEqual([])
        expect(current.maybeNotice).toEqual(
          Option.some(
            Notice.Failed({ reason: 'Could not re-run Área. disk full' }),
          ),
        )
        expect(
          Loaded.matchOrElse<number>(
            current.loaded,
            { Loaded: ({ staleCounts }) => Record.size(staleCounts) },
            () => 0,
          ),
        ).toBe(1)
      }),
    )
  })

  test('ClickedRerun while the classifier is busy does nothing', () => {
    story(
      update,
      given(withBusy(stale, 'area')),
      message(Message.ClickedRerun({ id: 'area' })),
      model(current => {
        expect(current.busy).toEqual(['area'])
      }),
      Command.expectNone(),
    )
  })

  test('ClickedDismissNotice clears the notice', () => {
    story(
      update,
      given(
        modifyFields(stale, {
          maybeNotice: () =>
            Option.some(Notice.Queued({ id: 'area', count: 1 })),
        }),
      ),
      message(Message.ClickedDismissNotice()),
      model(current => {
        expect(current.maybeNotice).toEqual(Option.none())
      }),
    )
  })
})

describe('the editor', () => {
  const opened = enterRoute(withLoaded([area, urgent], { area: 2 }), {
    _tag: 'SettingsClassifier',
    id: 'area',
  }).model

  const saved = modifyFields(area, {
    name: () => 'Área nueva',
    version: () => 3,
  })

  test("the editor's own Messages are folded into it", () => {
    story(
      update,
      given(opened),
      message(editorMessage('Otro nombre')),
      model(current => {
        expect(nameInEditor(current)).toEqual(Option.some('Otro nombre'))
      }),
      expectNoOutMessage(),
    )
  })

  test('a Message for an editor that is not open changes nothing', () => {
    story(
      update,
      given(withLoaded([area])),
      message(editorMessage('Nada')),
      model(current => {
        expect(current).toEqual(withLoaded([area]))
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })

  test('Saved replaces the classifier in the list, asks for the list and reads it again', () => {
    story(
      update,
      given(opened),
      message(
        Message.GotEditorMessage({
          message: Editor.Message.CompletedSaveClassifier({
            classifier: saved,
          }),
        }),
      ),
      model(current => {
        expect(classifiersOf(current)).toEqual([saved, urgent])
      }),
      Command.expectHas(LoadClassifiers()),
      expectOutMessage(OutMessage.RequestedNavigate({ href: LIST_HREF })),
      Command.resolve(
        LoadClassifiers,
        Message.CompletedLoadClassifiers({
          classifiers: [saved, urgent],
          staleCounts: { area: 312 },
          tests: [],
        }),
      ),
    )
  })

  test('Saved adds a new classifier to the list', () => {
    const fresh = modifyFields(urgent, {
      id: () => 'fresh',
      name: () => 'Nuevo',
    })

    story(
      update,
      given(
        enterRoute(withLoaded([area]), { _tag: 'SettingsClassifierNew' }).model,
      ),
      message(
        Message.GotEditorMessage({
          message: Editor.Message.CompletedSaveClassifier({
            classifier: fresh,
          }),
        }),
      ),
      model(current => {
        expect(classifiersOf(current)).toEqual([area, fresh])
      }),
      Command.expectHas(LoadClassifiers()),
      expectOutMessage(OutMessage.RequestedNavigate({ href: LIST_HREF })),
      Command.resolve(
        LoadClassifiers,
        Message.CompletedLoadClassifiers({
          classifiers: [area, fresh],
          staleCounts: {},
          tests: [],
        }),
      ),
    )
  })

  test('Deleted removes the classifier and its stale count and asks for the list', () => {
    story(
      update,
      given(opened),
      message(
        Message.GotEditorMessage({
          message: Editor.Message.CompletedDeleteClassifier({ id: 'area' }),
        }),
      ),
      model(current => {
        expect(classifiersOf(current)).toEqual([urgent])
        expect(
          Loaded.matchOrElse<Record<string, number>>(
            current.loaded,
            { Loaded: ({ staleCounts }) => staleCounts },
            () => ({ unexpected: 1 }),
          ),
        ).toEqual({})
      }),
      expectOutMessage(OutMessage.RequestedNavigate({ href: LIST_HREF })),
    )
  })

  test('the list address is the Classifiers route', () => {
    expect(LIST_HREF).toBe(settingsClassifiersRouter())
  })
})

describe('the Commands', () => {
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

  const failing = new ClassificationStoreError({ reason: 'disk full' })

  const provide = (database: TestDatabase) =>
    Effect.provideService(Database._tag, Ref.makeUnsafe(Option.some(database)))

  describe('LoadClassifiers', () => {
    test('reads the classifiers and the stale counts of the store', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          yield* database.classification.saveClassifier(area)
          yield* database.classification.saveClassifier(urgent)

          return yield* LoadClassifiers().effect.pipe(provide(database))
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.CompletedLoadClassifiers({
          classifiers: [area, urgent],
          staleCounts: {},
          tests: [],
        }),
      )
    })

    test('reads an empty store as an empty list', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase

          return yield* LoadClassifiers().effect.pipe(provide(database))
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.CompletedLoadClassifiers({
          classifiers: [],
          staleCounts: {},
          tests: [],
        }),
      )
    })

    test('says the database is not open while it is not', async () => {
      const result = await Effect.runPromise(
        LoadClassifiers().effect.pipe(
          Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
        ),
      )

      expect(result).toEqual(
        Message.FailedLoadClassifiers({
          reason: 'The database is not open yet.',
        }),
      )
    })

    test('reports a failure of the store', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase

          return yield* LoadClassifiers().effect.pipe(
            provide({
              ...database,
              classification: {
                ...database.classification,
                staleCounts: Effect.fail(failing),
              },
            }),
          )
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.FailedLoadClassifiers({ reason: 'disk full' }),
      )
    })
  })

  describe('UpdateClassifier', () => {
    test('saves the classifier and reports it', async () => {
      const toggled = modifyFields(area, { isEnabled: () => false })

      const { result, stored } = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          yield* database.classification.saveClassifier(area)
          const done = yield* UpdateClassifier({
            classifier: toggled,
          }).effect.pipe(provide(database))
          const after = yield* LoadClassifiers().effect.pipe(provide(database))

          return { result: done, stored: after }
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.CompletedUpdateClassifier({ classifier: toggled }),
      )
      expect(stored).toEqual(
        Message.CompletedLoadClassifiers({
          classifiers: [toggled],
          staleCounts: {},
          tests: [],
        }),
      )
    })

    test('reports a failure of the store against the classifier', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase

          return yield* UpdateClassifier({ classifier: area }).effect.pipe(
            provide({
              ...database,
              classification: {
                ...database.classification,
                saveClassifier: () => Effect.fail(failing),
              },
            }),
          )
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.FailedUpdateClassifier({ id: 'area', reason: 'disk full' }),
      )
    })
  })

  describe('RequeueStale', () => {
    test('reports how many messages were queued', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          yield* database.classification.saveClassifier(area)

          return yield* RequeueStale({ id: 'area' }).effect.pipe(
            provide(database),
          )
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.CompletedRequeueStale({ id: 'area', count: 0 }),
      )
    })

    test('reports a failure of the store against the classifier', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase

          return yield* RequeueStale({ id: 'area' }).effect.pipe(
            provide({
              ...database,
              classification: {
                ...database.classification,
                requeueStale: () => Effect.fail(failing),
              },
            }),
          )
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.FailedRequeueStale({ id: 'area', reason: 'disk full' }),
      )
    })

    test('says the database is not open while it is not', async () => {
      const result = await Effect.runPromise(
        RequeueStale({ id: 'area' }).effect.pipe(
          Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
        ),
      )

      expect(result).toEqual(
        Message.FailedRequeueStale({
          id: 'area',
          reason: 'The database is not open yet.',
        }),
      )
    })
  })
})

describe('the tabs', () => {
  const testsRoute = { _tag: 'SettingsClassifierTests', id: 'area' } as const

  const historyRoute = {
    _tag: 'SettingsClassifierHistory',
    id: 'area',
  } as const

  const defineRoute = { _tag: 'SettingsClassifier', id: 'area' } as const

  test('the tests route builds the Tests tab for the classifier and reads its cases', () => {
    const entered = enterRoute(withLoaded([area]), testsRoute)

    expect(entered.model.maybeTarget).toEqual(
      Option.some(Target.Existing({ id: 'area', tab: 'Tests' })),
    )
    expect(
      Option.map(entered.model.maybeTests, tests => tests.classifier.id),
    ).toEqual(Option.some('area'))
    expect(entered.model.maybeHistory).toEqual(Option.none())
    expect(entered.commands?.map(({ name }) => name)).toEqual([
      'LoadTests',
      'LoadClassifiers',
    ])
  })

  test('the history route builds the History tab and drops the Tests one', () => {
    const onTests = enterRoute(withLoaded([area]), testsRoute).model
    const entered = enterRoute(onTests, historyRoute)

    expect(entered.model.maybeTests).toEqual(Option.none())
    expect(
      Option.map(entered.model.maybeHistory, history => history.classifier.id),
    ).toEqual(Option.some('area'))
    expect(entered.commands?.map(({ name }) => name)).toEqual([
      'LoadRun',
      'CountEligible',
      'LoadClassifiers',
    ])
  })

  test('the define route keeps the editor and drops the tab models', () => {
    const onHistory = enterRoute(withLoaded([area]), historyRoute).model
    const entered = enterRoute(onHistory, defineRoute)

    expect(entered.model.maybeHistory).toEqual(Option.none())
    expect(idInEditor(entered.model)).toEqual(Option.some('area'))
  })

  test('a tab is built once the list is loaded, and a reload hands it the classifier again', () => {
    const renamed = modifyFields(area, {
      name: () => 'Área 2',
      version: () => 3,
    })

    story(
      update,
      given(enterRoute(init(), testsRoute).model),
      model(current => {
        expect(current.maybeTests).toEqual(Option.none())
      }),
      message(
        Message.CompletedLoadClassifiers({
          classifiers: [area],
          staleCounts: {},
          tests: [],
        }),
      ),
      model(current => {
        expect(
          Option.map(current.maybeTests, tests => tests.classifier),
        ).toEqual(Option.some(area))
      }),
      Command.expectExact(Tests.LoadTests({ classifierId: 'area' })),
      Command.resolve(
        Tests.LoadTests,
        Tests.Message.CompletedLoadTests({ tests: [] }),
      ),
      message(
        Message.CompletedLoadClassifiers({
          classifiers: [renamed],
          staleCounts: {},
          tests: [],
        }),
      ),
      model(current => {
        expect(
          Option.map(current.maybeTests, tests => tests.classifier),
        ).toEqual(Option.some(renamed))
      }),
    )
  })

  test('a classifier the list no longer holds has no tab model', () => {
    const entered = enterRoute(withLoaded([urgent]), testsRoute)

    expect(entered.model.maybeTests).toEqual(Option.none())
  })

  test('choosing a tab asks for its address', () => {
    story(
      update,
      given(enterRoute(withLoaded([area]), defineRoute).model),
      message(
        Message.GotTabsMessage({
          message: Tabs.Message.SelectedTab({ index: 2, value: 'History' }),
        }),
      ),
      expectOutMessage(
        OutMessage.RequestedNavigate({
          href: '/settings/classifiers/area/history',
        }),
      ),
      Command.resolve(Tabs.FocusTab, Tabs.Message.CompletedFocusTab()),
    )
  })
})

describe('the settings', () => {
  const kev4b = 'onnx-community/kev-4b-ONNX'

  const withSettings = (
    current: Model,
    settings: AppSettings = DEFAULTS,
  ): Model => update(current, Message.CompletedLoadSettings({ settings })).model

  test('CompletedLoadSettings holds the settings and fills the textarea', () => {
    const loaded = withSettings(
      init(),
      withBusinessDescription(DEFAULTS, 'a dental clinic'),
    )

    expect(loaded.maybeSettings).toEqual(
      Option.some(withBusinessDescription(DEFAULTS, 'a dental clinic')),
    )
    expect(loaded.descriptionDraft).toBe('a dental clinic')
    expect(isDescriptionDirty(loaded)).toBe(false)
  })

  test('a reload leaves a textarea the person has typed into alone', () => {
    const typed = update(
      withSettings(init()),
      Message.UpdatedDescriptionDraft({ value: 'a bakery' }),
    ).model

    expect(isDescriptionDirty(typed)).toBe(true)
    expect(withSettings(typed).descriptionDraft).toBe('a bakery')
  })

  test('SelectedDecisionModel saves the new model at once', () => {
    story(
      update,
      given(withSettings(init())),
      message(Message.SelectedDecisionModel({ modelId: kev4b })),
      model(current => {
        expect(current.settingsSave).toEqual(SettingsSave.Saving())
        expect(
          Option.map(
            current.maybeSettings,
            settings => settings.classification,
          ),
        ).toEqual(Option.some({ modelId: kev4b }))
      }),
      Command.expectExact(
        SaveSettings({ settings: withDecisionModel(DEFAULTS, kev4b) }),
      ),
      Command.resolve(
        SaveSettings,
        Message.CompletedSaveSettings({
          settings: withDecisionModel(DEFAULTS, kev4b),
        }),
      ),
      model(current => {
        expect(current.settingsSave).toEqual(SettingsSave.Idle())
      }),
      expectNoOutMessage(),
    )
  })

  test('selecting the model already chosen, or before the settings are read, does nothing', () => {
    story(
      update,
      given(withSettings(init())),
      message(
        Message.SelectedDecisionModel({
          modelId: DEFAULTS.classification.modelId,
        }),
      ),
      Command.expectNone(),
    )
    story(
      update,
      given(init()),
      message(Message.SelectedDecisionModel({ modelId: kev4b })),
      Command.expectNone(),
    )
  })

  test('ClickedSaveDescription saves the trimmed draft, and only when dirty', () => {
    story(
      update,
      given(withSettings(init())),
      message(Message.ClickedSaveDescription()),
      Command.expectNone(),
      message(Message.UpdatedDescriptionDraft({ value: '  a bakery \n' })),
      message(Message.ClickedSaveDescription()),
      model(current => {
        expect(current.settingsSave).toEqual(SettingsSave.Saving())
      }),
      Command.expectExact(
        SaveSettings({
          settings: withBusinessDescription(DEFAULTS, 'a bakery'),
        }),
      ),
      Command.resolve(
        SaveSettings,
        Message.CompletedSaveSettings({
          settings: withBusinessDescription(DEFAULTS, 'a bakery'),
        }),
      ),
      model(current => {
        expect(isDescriptionDirty(current)).toBe(false)
      }),
    )
  })

  test('a second save waits for the first', () => {
    const saving = update(
      withSettings(init()),
      Message.SelectedDecisionModel({ modelId: kev4b }),
    ).model

    story(
      update,
      given(
        update(saving, Message.UpdatedDescriptionDraft({ value: 'x' })).model,
      ),
      message(Message.ClickedSaveDescription()),
      Command.expectNone(),
    )
  })

  test('a failed save keeps the reason and reads the settings again', () => {
    story(
      update,
      given(withSettings(init())),
      message(Message.SelectedDecisionModel({ modelId: kev4b })),
      Command.resolve(
        SaveSettings,
        Message.FailedSaveSettings({ reason: 'disk full' }),
      ),
      model(current => {
        expect(current.settingsSave).toEqual(
          SettingsSave.Failed({ reason: 'disk full' }),
        )
      }),
      Command.expectExact(LoadSettings()),
      Command.resolve(
        LoadSettings,
        Message.CompletedLoadSettings({ settings: DEFAULTS }),
      ),
      model(current => {
        expect(current.maybeSettings).toEqual(Option.some(DEFAULTS))
      }),
    )
  })

  test('FailedLoadSettings shows a notice, except while the database is not open yet', () => {
    const failed = update(
      init(),
      Message.FailedLoadSettings({ reason: 'disk full' }),
    ).model

    expect(failed.maybeNotice).toEqual(
      Option.some(
        Notice.Failed({ reason: 'Could not read the settings. disk full' }),
      ),
    )
    expect(
      update(
        init(),
        Message.FailedLoadSettings({ reason: 'The database is not open yet.' }),
      ).model.maybeNotice,
    ).toEqual(Option.none())
  })

  test('CompletedCheckDecisionModels holds what is downloaded; a failed check changes nothing', () => {
    const checked = update(
      init(),
      Message.CompletedCheckDecisionModels({ downloaded: [kev4b] }),
    ).model

    expect(checked.maybeDownloaded).toEqual(Option.some([kev4b]))
    expect(
      update(checked, Message.FailedCheckDecisionModels({ reason: 'x' })).model
        .maybeDownloaded,
    ).toEqual(Option.some([kev4b]))
  })

  describe('the Commands', () => {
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

    const provide = (database: Effect.Success<typeof makeDatabase>) =>
      Effect.provideService(
        Database._tag,
        Ref.makeUnsafe(Option.some(database)),
      )

    test('LoadSettings reads the store', async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          yield* database.settings.save(withDecisionModel(DEFAULTS, kev4b))

          return yield* LoadSettings().effect.pipe(provide(database))
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.CompletedLoadSettings({
          settings: withDecisionModel(DEFAULTS, kev4b),
        }),
      )
    })

    test('SaveSettings writes the store', async () => {
      const { result, stored } = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          const saved = yield* SaveSettings({
            settings: withBusinessDescription(DEFAULTS, 'a bakery'),
          }).effect.pipe(provide(database))

          return {
            result: saved,
            stored: yield* SubscriptionRef.get(database.settings.settings),
          }
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.CompletedSaveSettings({
          settings: withBusinessDescription(DEFAULTS, 'a bakery'),
        }),
      )
      expect(stored).toEqual(withBusinessDescription(DEFAULTS, 'a bakery'))
    })

    test('both say the database is not open while it is not', async () => {
      const closed = Effect.provideService(
        Database._tag,
        Ref.makeUnsafe(Option.none()),
      )

      expect(
        await Effect.runPromise(LoadSettings().effect.pipe(closed)),
      ).toEqual(
        Message.FailedLoadSettings({ reason: 'The database is not open yet.' }),
      )
      expect(
        await Effect.runPromise(
          SaveSettings({ settings: DEFAULTS }).effect.pipe(closed),
        ),
      ).toEqual(
        Message.FailedSaveSettings({ reason: 'The database is not open yet.' }),
      )
    })

    test('CheckDecisionModels says which kev models are cached', async () => {
      const file = (modelId: string): CachedFile => ({
        modelId,
        url: `https://huggingface.co/${modelId}/resolve/main/onnx/model.onnx`,
        file: 'onnx/model.onnx',
        size: 1,
      })
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const fake = yield* FakeClient.make({
            generate: () => [],
            cached: [file(kev4b)],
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

          return yield* CheckDecisionModels().effect.pipe(
            Effect.provideService(
              Engine._tag,
              Ref.makeUnsafe(Option.some(engine)),
            ),
          )
        }).pipe(Effect.scoped),
      )

      expect(result).toEqual(
        Message.CompletedCheckDecisionModels({ downloaded: [kev4b] }),
      )
    })

    test('CheckDecisionModels fails without an engine', async () => {
      const result = await Effect.runPromise(
        CheckDecisionModels().effect.pipe(
          Effect.provideService(Engine._tag, Ref.makeUnsafe(Option.none())),
        ),
      )

      expect(result).toEqual(
        Message.FailedCheckDecisionModels({
          reason: 'The engine is not running.',
        }),
      )
    })
  })
})
