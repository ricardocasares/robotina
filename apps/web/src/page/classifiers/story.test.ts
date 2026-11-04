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
import { AuthStore, MessageStore } from '@robotina/whatsapp'

import { Engine } from '../../ai/engine'
import {
  ClassificationStore,
  ClassificationStoreError,
} from '../../classification/store'
import {
  type AppSettings,
  DEFAULTS,
  businessDescription,
  decisionModelId,
  maybeGeneratorModelId,
  withBusinessDescription,
  withDecisionModel,
  withGeneratorModel,
} from '../../domain/appSettings'
import { type Classifier, Kind } from '../../domain/classifier'
import { Link } from '../../domain/session'
import { AppRoute, type ClassifiersRoute, classifiersRouter } from '../../route'
import { SettingsStore } from '../../settings/store'
import { ChatStore } from '../../whatsapp/chatStore'
import { Database } from '../../whatsapp/database'
import * as Editor from './editor'
import * as History from './history'
import {
  CheckDecisionModels,
  LoadClassifiers,
  LoadExamples,
  LoadSettings,
  Loaded,
  Message,
  type Model,
  Notice,
  OutMessage,
  RequeueStale,
  SaveDecisionModel,
  SettingsSave,
  Target,
  UpdateClassifier,
  classifiersOf,
  enterRoute,
  init,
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
  hue: 200,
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
  hue: 200,
  version: 1,
  updatedAt: 1_700_000_100,
}

const LIST_HREF = '/classifiers'

const listRoute = AppRoute.Classifiers()
const newRoute = AppRoute.ClassifierNew()
const historyRoute = AppRoute.ClassifierHistory()
const testsRoute = (maybeClassifierId: Option.Option<string> = Option.none()) =>
  AppRoute.ClassifierTests({ classifier: maybeClassifierId })
const editRoute = (id: string) => AppRoute.ClassifierEdit({ id })

const commandNamesOf = (
  commands: ReadonlyArray<{ readonly name: string }> | undefined,
): ReadonlyArray<string> => (commands ?? []).map(({ name }) => name)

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

describe('entering the area', () => {
  test('the list route reads the list and targets nothing', () => {
    const entered = enterRoute(init(), listRoute)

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
    const entered = enterRoute(init(), newRoute)

    expect(entered.model.maybeTarget).toEqual(Option.some(Target.New()))
    expect(Option.isSome(entered.model.maybeEditor)).toBe(true)
    expect(idInEditor(entered.model)).toEqual(Option.none())
  })

  test('an existing route waits for the list before it opens the editor', () => {
    story(
      update,
      given(enterRoute(init(), editRoute('area')).model),
      model(current => {
        expect(current.maybeTarget).toEqual(
          Option.some(Target.Existing({ id: 'area' })),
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
    const entered = enterRoute(withLoaded([area, urgent]), editRoute('urgent'))

    expect(idInEditor(entered.model)).toEqual(Option.some('urgent'))
    expect(entered.model.loaded._tag).toBe('Loaded')
    expect(entered.commands?.map(({ name }) => name)).toEqual([
      'LoadClassifiers',
    ])
  })

  test('an id the list does not hold leaves the editor closed', () => {
    story(
      update,
      given(enterRoute(init(), editRoute('gone')).model),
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
    const opened = enterRoute(withLoaded([area]), editRoute('area'))
    const closed = enterRoute(opened.model, listRoute)

    expect(Option.isSome(opened.model.maybeEditor)).toBe(true)
    expect(closed.model.maybeEditor).toEqual(Option.none())
    expect(closed.model.maybeTarget).toEqual(Option.none())
  })

  test('going from one classifier to another builds the editor of the other', () => {
    const first = enterRoute(withLoaded([area, urgent]), editRoute('area'))
    const second = enterRoute(first.model, editRoute('urgent'))

    expect(idInEditor(second.model)).toEqual(Option.some('urgent'))
  })

  test('entering the same classifier again keeps the open editor and its edits', () => {
    story(
      update,
      given(enterRoute(withLoaded([area]), editRoute('area')).model),
      message(editorMessage('Mi área')),
      model(current => {
        const reentered = enterRoute(current, editRoute('area'))

        expect(nameInEditor(reentered.model)).toEqual(Option.some('Mi área'))
      }),
    )
  })

  test('the new route keeps an open editor for a fresh classifier and its edits', () => {
    story(
      update,
      given(enterRoute(init(), newRoute).model),
      message(editorMessage('Borrador')),
      model(current => {
        const reentered = enterRoute(current, newRoute)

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
    const entered = enterRoute(init(), newRoute)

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
      given(enterRoute(withLoaded([area]), editRoute('area')).model),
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
      given(enterRoute(init(), newRoute).model),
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
          Option.some(Notice.Queued({ count: 312 })),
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
          maybeNotice: () => Option.some(Notice.Queued({ count: 1 })),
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
  const opened = enterRoute(
    withLoaded([area, urgent], { area: 2 }),
    editRoute('area'),
  ).model

  const saved = modifyFields(area, {
    name: () => 'Área nueva',
    version: () => 3,
  })

  const fresh = modifyFields(urgent, {
    id: () => 'fresh',
    name: () => 'Nuevo',
  })

  const completedSave = (classifier: Classifier): Message =>
    Message.GotEditorMessage({
      message: Editor.Message.CompletedSaveClassifier({ classifier }),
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
      message(completedSave(saved)),
      model(current => {
        expect(classifiersOf(current)).toEqual([saved, urgent])
        expect(current.maybeEditor).toEqual(Option.none())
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
    story(
      update,
      given(enterRoute(withLoaded([area]), newRoute).model),
      message(completedSave(fresh)),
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

  test('Saved leaves a notice that says it was a new classifier, for the list to show', () => {
    story(
      update,
      given(enterRoute(withLoaded([area]), newRoute).model),
      message(completedSave(fresh)),
      model(current => {
        expect(current.maybeNotice).toEqual(
          Option.some(Notice.Saved({ classifier: fresh })),
        )
      }),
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

  test('Saved leaves a notice that says it was an edit when the classifier existed', () => {
    story(
      update,
      given(opened),
      message(completedSave(saved)),
      model(current => {
        expect(current.maybeNotice).toEqual(
          Option.some(Notice.Saved({ classifier: saved })),
        )
      }),
      Command.resolve(
        LoadClassifiers,
        Message.CompletedLoadClassifiers({
          classifiers: [saved, urgent],
          staleCounts: {},
          tests: [],
        }),
      ),
    )
  })

  test('the notice of a save survives the navigation to the list and the reading of it', () => {
    const afterSave = update(opened, completedSave(saved)).model
    const onList = enterRoute(afterSave, listRoute).model
    const read = update(
      onList,
      Message.CompletedLoadClassifiers({
        classifiers: [saved, urgent],
        staleCounts: {},
        tests: [],
      }),
    ).model

    expect(read.maybeNotice).toEqual(
      Option.some(Notice.Saved({ classifier: saved })),
    )
  })

  test('Saved ends a fresh classifier`s editor: it is gone and a new walk to the form starts blank', () => {
    const afterSave = update(
      update(
        enterRoute(withLoaded([area]), newRoute).model,
        editorMessage('Nuevo'),
      ).model,
      completedSave(fresh),
    ).model
    const again = enterRoute(afterSave, newRoute)

    expect(afterSave.maybeEditor).toEqual(Option.none())
    expect(nameInEditor(again.model)).toEqual(Option.some(''))
  })

  test('Deleted removes the classifier and its stale count, says so and asks for the list', () => {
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
        expect(current.maybeEditor).toEqual(Option.none())
        expect(
          Loaded.matchOrElse<Record<string, number>>(
            current.loaded,
            { Loaded: ({ staleCounts }) => staleCounts },
            () => ({ unexpected: 1 }),
          ),
        ).toEqual({})
        expect(current.maybeNotice).toEqual(
          Option.some(Notice.Deleted({ name: 'Área' })),
        )
      }),
      Command.expectNone(),
      expectOutMessage(OutMessage.RequestedNavigate({ href: LIST_HREF })),
    )
  })

  test('Cancel closes a fresh editor and asks for the list, without a notice or a reading', () => {
    const typed = update(
      enterRoute(withLoaded([area]), newRoute).model,
      editorMessage('Borrador'),
    ).model

    story(
      update,
      given(typed),
      message(
        Message.GotEditorMessage({ message: Editor.Message.ClickedCancel() }),
      ),
      model(current => {
        expect(current.maybeEditor).toEqual(Option.none())
        expect(current.maybeNotice).toEqual(Option.none())
        expect(classifiersOf(current)).toEqual([area])
      }),
      Command.expectNone(),
      expectOutMessage(OutMessage.RequestedNavigate({ href: LIST_HREF })),
    )
  })

  test('Cancel on a stored classifier`s editor closes it and asks for the list', () => {
    story(
      update,
      given(opened),
      message(
        Message.GotEditorMessage({ message: Editor.Message.ClickedCancel() }),
      ),
      model(current => {
        expect(current.maybeEditor).toEqual(Option.none())
        expect(classifiersOf(current)).toEqual([area, urgent])
      }),
      expectOutMessage(OutMessage.RequestedNavigate({ href: LIST_HREF })),
    )
  })

  test('the list address is the Classifiers route', () => {
    expect(LIST_HREF).toBe(classifiersRouter())
  })
})

describe('the fresh editor outlives a walk around the area', () => {
  const walkedFrom = (route: ClassifiersRoute) =>
    enterRoute(
      update(
        enterRoute(withLoaded([area, urgent]), newRoute).model,
        editorMessage('Borrador'),
      ).model,
      route,
    )

  test('the list keeps it, and so do the tests, the history and every address between', () => {
    const away: ReadonlyArray<ClassifiersRoute> = [
      listRoute,
      testsRoute(),
      testsRoute(Option.some('area')),
      historyRoute,
    ]

    expect(away.map(route => nameInEditor(walkedFrom(route).model))).toEqual(
      away.map(() => Option.some('Borrador')),
    )
  })

  test('coming back to the form shows what was typed', () => {
    const away = walkedFrom(historyRoute).model
    const back = enterRoute(away, newRoute)

    expect(nameInEditor(back.model)).toEqual(Option.some('Borrador'))
    expect(idInEditor(back.model)).toEqual(Option.none())
  })

  test('a reload of the list while the person is elsewhere keeps it', () => {
    const away = walkedFrom(listRoute).model
    const reloaded = update(
      away,
      Message.CompletedLoadClassifiers({
        classifiers: [area, urgent],
        staleCounts: {},
        tests: [],
      }),
    ).model

    expect(nameInEditor(reloaded)).toEqual(Option.some('Borrador'))
  })

  test('Cancel ends it, wherever it is asked from', () => {
    const cancelled = update(
      walkedFrom(newRoute).model,
      Message.GotEditorMessage({ message: Editor.Message.ClickedCancel() }),
    ).model

    expect(cancelled.maybeEditor).toEqual(Option.none())
    expect(nameInEditor(enterRoute(cancelled, newRoute).model)).toEqual(
      Option.some(''),
    )
  })

  test('a stored classifier`s editor is not kept behind the other pages', () => {
    const opened = enterRoute(
      withLoaded([area, urgent]),
      editRoute('area'),
    ).model
    const away = enterRoute(opened, listRoute).model

    expect(Option.isSome(opened.maybeEditor)).toBe(true)
    expect(away.maybeEditor).toEqual(Option.none())
  })

  test('a save that completes while the person is on another page still counts as a new classifier', () => {
    const fresh = modifyFields(urgent, {
      id: () => 'fresh',
      name: () => 'Nuevo',
    })
    const away = walkedFrom(testsRoute()).model
    const completed = update(
      away,
      Message.GotEditorMessage({
        message: Editor.Message.CompletedSaveClassifier({ classifier: fresh }),
      }),
    )

    expect(completed.model.maybeNotice).toEqual(
      Option.some(Notice.Saved({ classifier: fresh })),
    )
  })
})

describe('the notices belong to the list', () => {
  const noticed = (): Model =>
    modifyFields(withLoaded([area, urgent]), {
      maybeNotice: () => Option.some(Notice.Saved({ classifier: area })),
    })

  const others: ReadonlyArray<readonly [string, ClassifiersRoute]> = [
    ['the fresh editor', newRoute],
    ['a classifier`s editor', editRoute('area')],
    ['the tests', testsRoute()],
    ['the tests of a classifier', testsRoute(Option.some('area'))],
    ['the history', historyRoute],
  ]

  test.each(others)('moving to %s drops the notice', (_name, route) => {
    expect(enterRoute(noticed(), route).model.maybeNotice).toEqual(
      Option.none(),
    )
  })

  test('entering the list keeps it, so a save, a delete or a failure is read there', () => {
    expect(enterRoute(noticed(), listRoute).model.maybeNotice).toEqual(
      Option.some(Notice.Saved({ classifier: area })),
    )
    expect(
      enterRoute(
        modifyFields(withLoaded([area]), {
          maybeNotice: () => Option.some(Notice.Deleted({ name: 'Otra' })),
        }),
        listRoute,
      ).model.maybeNotice,
    ).toEqual(Option.some(Notice.Deleted({ name: 'Otra' })))
  })

  test('a notice that is dropped does not come back when the person returns to the list', () => {
    const away = enterRoute(noticed(), testsRoute()).model
    const back = enterRoute(away, listRoute).model

    expect(back.maybeNotice).toEqual(Option.none())
  })

  test('ClickedDismissNotice clears a saved or a deleted notice too', () => {
    expect(
      update(noticed(), Message.ClickedDismissNotice()).model.maybeNotice,
    ).toEqual(Option.none())
    expect(
      update(
        modifyFields(noticed(), {
          maybeNotice: () => Option.some(Notice.Deleted({ name: 'Área' })),
        }),
        Message.ClickedDismissNotice(),
      ).model.maybeNotice,
    ).toEqual(Option.none())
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

describe('the other pages', () => {
  const noTestsFilter = testsRoute()

  test('the history route builds the History page from the list once it is loaded', () => {
    const entered = enterRoute(withLoaded([area, urgent]), historyRoute)

    expect(entered.model.maybeTarget).toEqual(Option.some(Target.History()))
    expect(Option.isSome(entered.model.maybeHistory)).toBe(true)
    expect(entered.model.maybeTests).toEqual(Option.none())
  })

  test('the history route waits for the list, then builds the page', () => {
    const waiting = enterRoute(init(), historyRoute)

    expect(waiting.model.maybeHistory).toEqual(Option.none())

    const loaded = update(
      waiting.model,
      Message.CompletedLoadClassifiers({
        classifiers: [area, urgent],
        staleCounts: {},
        tests: [],
      }),
    )

    expect(Option.isSome(loaded.model.maybeHistory)).toBe(true)
  })

  test('the History page is built once and handed the list again after a reload', () => {
    const entered = enterRoute(withLoaded([area, urgent]), historyRoute).model
    const renamed = modifyFields(area, {
      name: () => 'Área 2',
      version: () => 3,
    })
    const reloaded = update(
      entered,
      Message.CompletedLoadClassifiers({
        classifiers: [renamed, urgent],
        staleCounts: {},
        tests: [],
      }),
    )

    expect(
      Option.map(reloaded.model.maybeHistory, history => history.classifiers),
    ).toEqual(Option.some([renamed, urgent]))
  })

  test('a list that was empty builds the pages again, so they read what the examples stored', () => {
    const onTests = enterRoute(withLoaded([]), noTestsFilter)
    const onHistory = enterRoute(withLoaded([]), historyRoute)
    const loaded = (model: Model) =>
      update(
        model,
        Message.CompletedLoadClassifiers({
          classifiers: [area, urgent],
          staleCounts: {},
          tests: [],
        }),
      )

    const tests = loaded(onTests.model)
    const history = loaded(onHistory.model)

    expect(
      Option.map(tests.model.maybeTests, page => page.classifiers),
    ).toEqual(Option.some([area, urgent]))
    expect(
      Option.map(tests.model.maybeTests, page => page.loaded._tag),
    ).toEqual(Option.some('Loading'))
    expect(tests.commands?.length ?? 0).toBeGreaterThan(0)
    expect(
      Option.map(history.model.maybeHistory, page => page.classifiers),
    ).toEqual(Option.some([area, urgent]))
    expect(history.commands?.length ?? 0).toBeGreaterThan(0)
  })

  test('a list that already had classifiers keeps the pages it hands the list to', () => {
    const entered = enterRoute(withLoaded([area]), historyRoute).model
    const reloaded = update(
      entered,
      Message.CompletedLoadClassifiers({
        classifiers: [area, urgent],
        staleCounts: {},
        tests: [],
      }),
    )

    expect(reloaded.commands).toEqual([])
  })

  test('leaving the history drops its page, and a later entry builds a new one', () => {
    const onHistory = enterRoute(withLoaded([area]), historyRoute).model
    const onList = enterRoute(onHistory, listRoute).model
    const back = enterRoute(onList, historyRoute).model

    expect(onList.maybeHistory).toEqual(Option.none())
    expect(Option.isSome(back.maybeHistory)).toBe(true)
  })

  test('the pages are for the route only: the list and the editors build neither', () => {
    const loaded = withLoaded([area, urgent])
    const routes: ReadonlyArray<ClassifiersRoute> = [
      listRoute,
      newRoute,
      editRoute('area'),
    ]

    routes.forEach(route => {
      const entered = enterRoute(loaded, route).model

      expect(entered.maybeTests).toEqual(Option.none())
      expect(entered.maybeHistory).toEqual(Option.none())
    })
  })

  test('the tests route targets every classifier`s tests and builds the Tests page from the list', () => {
    const entered = enterRoute(withLoaded([area, urgent]), noTestsFilter)

    expect(entered.model.maybeTarget).toEqual(
      Option.some(Target.Tests({ maybeClassifierId: Option.none() })),
    )
    expect(Option.isSome(entered.model.maybeTests)).toBe(true)
    expect(entered.model.maybeHistory).toEqual(Option.none())
  })

  test('the tests route with a classifier targets its filter', () => {
    const entered = enterRoute(
      withLoaded([area, urgent]),
      testsRoute(Option.some('area')),
    )

    expect(entered.model.maybeTarget).toEqual(
      Option.some(Target.Tests({ maybeClassifierId: Option.some('area') })),
    )
    expect(Option.isSome(entered.model.maybeTests)).toBe(true)
  })

  test('the Tests page waits for the list, then is built', () => {
    const waiting = enterRoute(init(), noTestsFilter).model

    expect(waiting.maybeTests).toEqual(Option.none())
    expect(
      Option.isSome(
        update(
          waiting,
          Message.CompletedLoadClassifiers({
            classifiers: [area],
            staleCounts: {},
            tests: [],
          }),
        ).model.maybeTests,
      ),
    ).toBe(true)
  })

  test('moving between the tests of one classifier and all of them keeps the page', () => {
    const all = enterRoute(withLoaded([area, urgent]), noTestsFilter).model
    const filtered = enterRoute(all, testsRoute(Option.some('area'))).model

    expect(filtered.maybeTests).not.toEqual(Option.none())
    expect(filtered.maybeTarget).toEqual(
      Option.some(Target.Tests({ maybeClassifierId: Option.some('area') })),
    )
  })

  test('leaving the tests drops their page', () => {
    const onTests = enterRoute(withLoaded([area]), noTestsFilter).model
    const onHistory = enterRoute(onTests, historyRoute).model

    expect(Option.isSome(onTests.maybeTests)).toBe(true)
    expect(onHistory.maybeTests).toEqual(Option.none())
    expect(Option.isSome(onHistory.maybeHistory)).toBe(true)
  })

  test('going from the tests to the history and back builds each fresh', () => {
    const loaded = withLoaded([area])
    const onTests = enterRoute(loaded, noTestsFilter).model
    const back = enterRoute(
      enterRoute(enterRoute(onTests, historyRoute).model, listRoute).model,
      noTestsFilter,
    ).model

    expect(Option.isSome(back.maybeTests)).toBe(true)
    expect(back.maybeHistory).toEqual(Option.none())
  })

  test('the Tests page is built from the list and the filter of the route, and its Commands are the area`s', () => {
    const list = [area, urgent]
    const filter = Option.some('area')
    const entered = enterRoute(withLoaded(list), testsRoute(filter))
    const built = Tests.init(list, filter)

    expect(entered.model.maybeTests).toEqual(Option.some(built.model))
    expect(commandNamesOf(entered.commands)).toEqual([
      ...commandNamesOf(built.commands),
      'LoadClassifiers',
    ])
  })

  test('the History page is built from the list, and its Commands are the area`s', () => {
    const list = [area, urgent]
    const entered = enterRoute(withLoaded(list), historyRoute)
    const built = History.init(list)

    expect(entered.model.maybeHistory).toEqual(Option.some(built.model))
    expect(commandNamesOf(entered.commands)).toEqual([
      ...commandNamesOf(built.commands),
      'LoadClassifiers',
    ])
  })

  test('a Tests page that exists asks for no Commands of its own again when the filter changes', () => {
    const list = [area, urgent]
    const all = enterRoute(withLoaded(list), noTestsFilter).model
    const filtered = enterRoute(all, testsRoute(Option.some('urgent')))

    expect(commandNamesOf(filtered.commands)).toEqual(['LoadClassifiers'])
    expect(filtered.model.maybeTests).toEqual(
      Option.map(all.maybeTests, tests =>
        Tests.receiveFilter(
          Tests.receiveClassifiers(tests, list),
          Option.some('urgent'),
        ),
      ),
    )
  })

  test('the filter of the route reaches a Tests page that exists, and so does the end of the filter', () => {
    const list = [area, urgent]
    const filtered = enterRoute(
      withLoaded(list),
      testsRoute(Option.some('area')),
    ).model
    const unfiltered = enterRoute(filtered, noTestsFilter).model

    expect(unfiltered.maybeTests).toEqual(
      Option.map(filtered.maybeTests, tests =>
        Tests.receiveFilter(
          Tests.receiveClassifiers(tests, list),
          Option.none(),
        ),
      ),
    )
  })

  test('a reload hands the Tests page the list again', () => {
    const renamed = modifyFields(area, {
      name: () => 'Área 2',
      version: () => 3,
    })
    const entered = enterRoute(withLoaded([area, urgent]), noTestsFilter).model
    const reloaded = update(
      entered,
      Message.CompletedLoadClassifiers({
        classifiers: [renamed, urgent],
        staleCounts: {},
        tests: [],
      }),
    ).model

    expect(reloaded.maybeTests).toEqual(
      Option.map(entered.maybeTests, tests =>
        Tests.receiveFilter(
          Tests.receiveClassifiers(tests, [renamed, urgent]),
          Option.none(),
        ),
      ),
    )
  })

  test('the pages` own Messages are folded into them', () => {
    const entered = enterRoute(withLoaded([area]), noTestsFilter).model
    const testsMessage = Tests.Message.CompletedLoadTests({ tests: [] })
    const afterTests = update(
      entered,
      Message.GotTestsMessage({ message: testsMessage }),
    )

    expect(afterTests.model.maybeTests).toEqual(
      Option.map(
        entered.maybeTests,
        tests => Tests.update(tests, testsMessage).model,
      ),
    )

    const onHistory = enterRoute(withLoaded([area]), historyRoute).model
    const historyMessage = History.Message.CompletedLoadRun({
      maybeRun: Option.none(),
    })
    const afterHistory = update(
      onHistory,
      Message.GotHistoryMessage({ message: historyMessage }),
    )

    expect(afterHistory.model.maybeHistory).toEqual(
      Option.map(
        onHistory.maybeHistory,
        history => History.update(history, historyMessage).model,
      ),
    )
  })

  test('a Message for a page that is not open changes nothing', () => {
    const loaded = withLoaded([area])

    expect(
      update(
        loaded,
        Message.GotTestsMessage({
          message: Tests.Message.CompletedLoadTests({ tests: [] }),
        }),
      ).model,
    ).toEqual(loaded)
    expect(
      update(
        loaded,
        Message.GotHistoryMessage({
          message: History.Message.CompletedLoadRun({
            maybeRun: Option.none(),
          }),
        }),
      ).model,
    ).toEqual(loaded)
  })

  test('every entry reads the list again and the list route reads the settings too', () => {
    const loaded = withLoaded([area])

    expect(commandNamesOf(enterRoute(loaded, historyRoute).commands)).toContain(
      'LoadClassifiers',
    )
    expect(
      commandNamesOf(enterRoute(loaded, noTestsFilter).commands),
    ).toContain('LoadClassifiers')
    expect(
      commandNamesOf(enterRoute(loaded, historyRoute).commands),
    ).not.toContain('LoadSettings')
    expect(commandNamesOf(enterRoute(loaded, listRoute).commands)).toEqual([
      'LoadClassifiers',
      'LoadSettings',
      'CheckDecisionModels',
    ])
  })
})

describe('the settings', () => {
  const kev4b = 'onnx-community/kev-4b-ONNX'

  const withSettings = (
    current: Model,
    settings: AppSettings = DEFAULTS,
  ): Model => update(current, Message.CompletedLoadSettings({ settings })).model

  test('Advanced starts closed and ToggledAdvanced opens and closes it', () => {
    story(
      update,
      given(init()),
      model(current => {
        expect(current.isAdvancedOpen).toBe(false)
      }),
      message(Message.ToggledAdvanced({ isOpen: true })),
      model(current => {
        expect(current.isAdvancedOpen).toBe(true)
      }),
      message(Message.ToggledAdvanced({ isOpen: false })),
      model(current => {
        expect(current.isAdvancedOpen).toBe(false)
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })

  test('CompletedLoadSettings holds the settings', () => {
    const loaded = withSettings(
      init(),
      withBusinessDescription(DEFAULTS, 'a dental clinic'),
    )

    expect(loaded.maybeSettings).toEqual(
      Option.some(withBusinessDescription(DEFAULTS, 'a dental clinic')),
    )
  })

  test('the page no longer holds a business description to edit', () => {
    expect(Object.keys(init())).not.toContain('descriptionDraft')
    expect(Object.keys(Message)).not.toContain('ClickedSaveDescription')
    expect(Object.keys(Message)).not.toContain('UpdatedDescriptionDraft')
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
        ).toEqual(
          Option.some({
            modelId: kev4b,
            maybeGeneratorModelId: Option.none(),
          }),
        )
      }),
      Command.expectExact(SaveDecisionModel({ modelId: kev4b })),
      Command.resolve(
        SaveDecisionModel,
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

  test('choosing the decision model keeps the language model and the description that are saved', () => {
    const saved = withGeneratorModel(
      withBusinessDescription(DEFAULTS, 'a bakery'),
      Option.some('someone/gemma'),
    )
    const chosen = update(
      withSettings(init(), saved),
      Message.SelectedDecisionModel({ modelId: kev4b }),
    )

    expect(Option.map(chosen.model.maybeSettings, decisionModelId)).toEqual(
      Option.some(kev4b),
    )
    expect(
      Option.map(chosen.model.maybeSettings, maybeGeneratorModelId),
    ).toEqual(Option.some(Option.some('someone/gemma')))
    expect(Option.map(chosen.model.maybeSettings, businessDescription)).toEqual(
      Option.some('a bakery'),
    )
    expect(chosen.commands?.map(({ name, args }) => [name, args])).toEqual([
      ['SaveDecisionModel', { modelId: kev4b }],
    ])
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

  test('a second selection waits for the first save', () => {
    const saving = update(
      withSettings(init()),
      Message.SelectedDecisionModel({ modelId: kev4b }),
    ).model

    story(
      update,
      given(saving),
      message(
        Message.SelectedDecisionModel({
          modelId: 'onnx-community/kev-0.6b-ONNX',
        }),
      ),
      Command.expectNone(),
    )
  })

  test('a failed save keeps the reason and reads the settings again', () => {
    story(
      update,
      given(withSettings(init())),
      message(Message.SelectedDecisionModel({ modelId: kev4b })),
      Command.resolve(
        SaveDecisionModel,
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

    test('SaveDecisionModel changes the model over what the store holds now', async () => {
      const { result, stored } = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          yield* database.settings.save(
            withBusinessDescription(DEFAULTS, 'a bakery'),
          )
          const saved = yield* SaveDecisionModel({
            modelId: kev4b,
          }).effect.pipe(provide(database))

          return {
            result: saved,
            stored: yield* SubscriptionRef.get(database.settings.settings),
          }
        }).pipe(Effect.scoped),
      )

      const expected = withDecisionModel(
        withBusinessDescription(DEFAULTS, 'a bakery'),
        kev4b,
      )
      expect(result).toEqual(
        Message.CompletedSaveSettings({ settings: expected }),
      )
      expect(stored).toEqual(expected)
    })

    test('LoadExamples saves the classifiers and tests and fills an empty business description', async () => {
      const { classifiers, tests, description, result } =
        await Effect.runPromise(
          Effect.gen(function* () {
            const database = yield* makeDatabase
            const result = yield* LoadExamples().effect.pipe(provide(database))

            return {
              result,
              classifiers: yield* SubscriptionRef.get(
                database.classification.classifiers,
              ),
              tests: yield* database.classification.tests,
              description: businessDescription(
                yield* SubscriptionRef.get(database.settings.settings),
              ),
            }
          }).pipe(Effect.scoped),
        )

      expect(result).toEqual(Message.CompletedLoadExamples())
      expect(classifiers.map(({ kind }) => kind._tag)).toEqual([
        'Choice',
        'Score',
        'YesNo',
      ])
      expect(tests.length).toBeGreaterThanOrEqual(15)
      expect(description).toContain('Dunder Mifflin')
    })

    test('LoadExamples leaves a business description the person wrote', async () => {
      const description = await Effect.runPromise(
        Effect.gen(function* () {
          const database = yield* makeDatabase
          yield* database.settings.save(
            withBusinessDescription(DEFAULTS, 'a bakery'),
          )
          yield* LoadExamples().effect.pipe(provide(database))

          return businessDescription(
            yield* SubscriptionRef.get(database.settings.settings),
          )
        }).pipe(Effect.scoped),
      )

      expect(description).toBe('a bakery')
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
          SaveDecisionModel({ modelId: kev4b }).effect.pipe(closed),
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

describe('the examples', () => {
  const loaded = modifyFields(init(), {
    loaded: () => Loaded.Loaded({ classifiers: [], staleCounts: {} }),
  })

  test('loading them issues one Command at a time, then says they are ready', () => {
    const clicked = update(loaded, Message.ClickedLoadExamples())

    expect(clicked.model.isLoadingExamples).toBe(true)
    expect(clicked.commands?.map(({ name }) => name)).toEqual(['LoadExamples'])
    expect(
      update(clicked.model, Message.ClickedLoadExamples()).commands,
    ).toBeUndefined()

    const done = update(clicked.model, Message.CompletedLoadExamples())

    expect(done.model.isLoadingExamples).toBe(false)
    expect(done.model.maybeNotice).toEqual(Option.some(Notice.ExamplesLoaded()))
    expect(done.commands?.map(({ name }) => name)).toEqual(['LoadClassifiers'])
  })

  test('a failure says so and lets the person try again', () => {
    const failed = update(
      modifyFields(loaded, { isLoadingExamples: () => true }),
      Message.FailedLoadExamples({ reason: 'disk full' }),
    )

    expect(failed.model.isLoadingExamples).toBe(false)
    expect(failed.model.maybeNotice).toEqual(
      Option.some(
        Notice.Failed({ reason: 'Could not load the examples. disk full' }),
      ),
    )
  })
})
