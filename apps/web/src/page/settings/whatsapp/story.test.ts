import { Context, Effect, Layer, Option, Ref } from 'effect'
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
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Animation, Dialog } from '@robotina/ui'
import {
  AuthStore,
  AuthStoreError,
  MessageStore,
  MessageStoreError,
} from '@robotina/whatsapp'
import type { AuthCreds, MessageStoreSummary } from '@robotina/whatsapp'

import { ClassificationStore } from '../../../classification/store'
import type { AccountDetails } from '../../../domain/account'
import { fromInput } from '../../../domain/phoneNumber'
import { Link } from '../../../domain/session'
import { SettingsStore } from '../../../settings/store'
import { ChatStore } from '../../../whatsapp/chatStore'
import { Database } from '../../../whatsapp/database'
import {
  Details,
  LoadDetails,
  Message,
  type Model,
  OutMessage,
  init,
  refresh,
  update,
} from './page'

const ME_ID = '5491112345678:12@s.whatsapp.net'

const LINKED_AT = Date.UTC(2025, 2, 14, 12) / 1000

const DIALOG_ID = 'whatsapp-unlink-dialog'

const account: AccountDetails = {
  meId: ME_ID,
  maybePhoneNumber: fromInput('5491112345678'),
  maybeDevice: Option.some(12),
  maybeLid: Option.some('123456789012345@lid'),
  maybeName: Option.some('Ana García'),
  maybePlatform: Option.some('android'),
  maybeLinkedAt: Option.some(LINKED_AT),
  maybeKeyIndex: Option.some(3),
  isHosted: false,
  registrationId: 4242,
  hasAppStateKeys: true,
  processedHistoryChunks: 7,
}

const summary: MessageStoreSummary = {
  messages: 1200,
  chats: 34,
  oldest: LINKED_AT,
  newest: LINKED_AT + 86_400,
}

const loaded = Details.Loaded({
  maybeAccount: Option.some(account),
  messages: summary,
  maybeDatabaseBytes: Option.some(48_000_000),
})

const withDetails = (details: Details): Model =>
  modifyFields(init(), { details: () => details })

const openedDialog = (): Model => update(init(), Message.ClickedUnlink()).model

const showUnlinkDialog = Dialog.ShowDialog({
  id: DIALOG_ID,
  focusSelector: '[data-foldkit-dialog-initial-focus]',
})

const toDialog = (dialogMessage: Dialog.Message): Message =>
  Message.GotConfirmDialogMessage({ message: dialogMessage })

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

const completedLoad = Message.CompletedLoadDetails({
  maybeAccount: Option.some(account),
  messages: summary,
  maybeDatabaseBytes: Option.some(48_000_000),
})

describe('init', () => {
  test('has read nothing, shows the technical details closed and the dialog closed', () => {
    const initial = init()

    expect(initial.details).toEqual(Details.Idle())
    expect(initial.isTechnicalDetailsOpen).toBe(false)
    expect(initial.confirmDialog.id).toBe(DIALOG_ID)
    expect(initial.confirmDialog.isOpen).toBe(false)
  })
})

describe('the confirmation dialog', () => {
  test('ClickedUnlink opens it and asks the document to show it, with no OutMessage', () => {
    story(
      update,
      given(init()),
      message(Message.ClickedUnlink()),
      model(current => {
        expect(current.confirmDialog.isOpen).toBe(true)
      }),
      Command.expectHas(showUnlinkDialog),
      expectNoOutMessage(),
      settledOpening,
    )
  })

  test('ClickedUnlink leaves the details alone', () => {
    story(
      update,
      given(withDetails(loaded)),
      message(Message.ClickedUnlink()),
      Command.expectExact(
        showUnlinkDialog,
        Animation.WaitForPaint({ generation: 1 }),
      ),
      settledOpening,
      model(current => {
        expect(current.details).toEqual(loaded)
        expect(current.confirmDialog.isOpen).toBe(true)
      }),
    )
  })

  test("the dialog's own Messages are folded into it, from opening to closing", () => {
    story(
      update,
      given(init()),
      message(toDialog(Dialog.Message.RequestedOpen())),
      model(current => {
        expect(current.confirmDialog.isOpen).toBe(true)
      }),
      Command.expectHas(showUnlinkDialog),
      settledOpening,
      message(toDialog(Dialog.Message.RequestedClose())),
      model(current => {
        expect(current.confirmDialog.isOpen).toBe(false)
      }),
      expectNoOutMessage(),
      settledClosing,
    )
  })

  test('ClickedConfirmUnlink closes it and asks the root to unlink', () => {
    story(
      update,
      given(openedDialog()),
      message(Message.ClickedConfirmUnlink()),
      model(current => {
        expect(current.confirmDialog.isOpen).toBe(false)
      }),
      Command.expectHas(Animation.WaitForPaint({ generation: 2 })),
      expectOutMessage(OutMessage.RequestedUnlink()),
      settledClosing,
    )
  })

  test('closing it through the dialog (Cancel) asks nothing of the root', () => {
    story(
      update,
      given(openedDialog()),
      message(toDialog(Dialog.Message.RequestedClose())),
      model(current => {
        expect(current.confirmDialog.isOpen).toBe(false)
      }),
      expectNoOutMessage(),
      settledClosing,
    )
  })

  test('ClickedConfirmUnlink leaves the details alone', () => {
    story(
      update,
      given(
        modifyFields(openedDialog(), {
          details: () => loaded,
        }),
      ),
      message(Message.ClickedConfirmUnlink()),
      model(current => {
        expect(current.details).toEqual(loaded)
      }),
      settledClosing,
    )
  })
})

describe('the connection', () => {
  test('ClickedReconnect asks the root for the connection and changes nothing', () => {
    story(
      update,
      given(withDetails(loaded)),
      message(Message.ClickedReconnect()),
      model(current => {
        expect(current).toEqual(withDetails(loaded))
      }),
      Command.expectNone(),
      expectOutMessage(OutMessage.RequestedReconnect()),
    )
  })
})

describe('the technical details', () => {
  test('ToggledTechnicalDetails opens and closes the disclosure', () => {
    story(
      update,
      given(init()),
      message(Message.ToggledTechnicalDetails({ isOpen: true })),
      model(current => {
        expect(current.isTechnicalDetailsOpen).toBe(true)
      }),
      message(Message.ToggledTechnicalDetails({ isOpen: false })),
      model(current => {
        expect(current.isTechnicalDetailsOpen).toBe(false)
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })
})

describe('reading the details', () => {
  test('ClickedRefreshDetails from Idle shows loading and reads', () => {
    story(
      update,
      given(init()),
      message(Message.ClickedRefreshDetails()),
      model(current => {
        expect(current.details).toEqual(Details.Loading())
      }),
      Command.expectExact(LoadDetails()),
      expectNoOutMessage(),
      Command.resolve(LoadDetails, completedLoad),
      model(current => {
        expect(current.details).toEqual(loaded)
      }),
    )
  })

  test('ClickedRefreshDetails after a failure shows loading again and reads', () => {
    story(
      update,
      given(
        withDetails(Details.Failed({ reason: 'The account is not open yet.' })),
      ),
      message(Message.ClickedRefreshDetails()),
      model(current => {
        expect(current.details).toEqual(Details.Loading())
      }),
      Command.expectExact(LoadDetails()),
      Command.resolve(LoadDetails, completedLoad),
      model(current => {
        expect(current.details).toEqual(loaded)
      }),
    )
  })

  test('ClickedRefreshDetails while loading reads again and keeps loading', () => {
    story(
      update,
      given(withDetails(Details.Loading())),
      message(Message.ClickedRefreshDetails()),
      model(current => {
        expect(current.details).toEqual(Details.Loading())
      }),
      Command.expectExact(LoadDetails()),
      Command.resolve(
        LoadDetails,
        Message.FailedLoadDetails({ reason: 'load creds' }),
      ),
      model(current => {
        expect(current.details).toEqual(
          Details.Failed({ reason: 'load creds' }),
        )
      }),
    )
  })

  test('ClickedRefreshDetails keeps what is loaded on show while it reads again', () => {
    story(
      update,
      given(withDetails(loaded)),
      message(Message.ClickedRefreshDetails()),
      model(current => {
        expect(current.details).toEqual(loaded)
      }),
      Command.expectExact(LoadDetails()),
      Command.resolve(
        LoadDetails,
        Message.FailedLoadDetails({ reason: 'load creds' }),
      ),
      model(current => {
        expect(current.details).toEqual(
          Details.Failed({ reason: 'load creds' }),
        )
      }),
    )
  })

  test('refresh reads from every state the same way', () => {
    const idle = refresh(init())
    const loading = refresh(withDetails(Details.Loading()))
    const reloading = refresh(withDetails(loaded))
    const failed = refresh(withDetails(Details.Failed({ reason: 'boom' })))

    expect(idle.model.details).toEqual(Details.Loading())
    expect(loading.model.details).toEqual(Details.Loading())
    expect(reloading.model.details).toEqual(loaded)
    expect(failed.model.details).toEqual(Details.Loading())

    const results = [idle, loading, reloading, failed]

    results.forEach(result => {
      expect(result.commands).toEqual([LoadDetails()])
    })
  })

  test('refresh leaves the dialog and the disclosure as they are', () => {
    const opened = modifyFields(openedDialog(), {
      isTechnicalDetailsOpen: () => true,
    })
    const refreshed = refresh(opened)

    expect(refreshed.model.confirmDialog).toEqual(opened.confirmDialog)
    expect(refreshed.model.isTechnicalDetailsOpen).toBe(true)
  })

  test('CompletedLoadDetails stores what was read', () => {
    story(
      update,
      given(withDetails(Details.Loading())),
      message(
        Message.CompletedLoadDetails({
          maybeAccount: Option.some(account),
          messages: summary,
          maybeDatabaseBytes: Option.some(48_000_000),
        }),
      ),
      model(current => {
        expect(current.details).toEqual(loaded)
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })

  test('CompletedLoadDetails replaces earlier details, and an earlier failure', () => {
    const next = Message.CompletedLoadDetails({
      maybeAccount: Option.none(),
      messages: { messages: 0, chats: 0 },
      maybeDatabaseBytes: Option.none(),
    })
    const expected = Details.Loaded({
      maybeAccount: Option.none(),
      messages: { messages: 0, chats: 0 },
      maybeDatabaseBytes: Option.none(),
    })

    story(
      update,
      given(withDetails(loaded)),
      message(next),
      model(current => {
        expect(current.details).toEqual(expected)
      }),
    )
    story(
      update,
      given(withDetails(Details.Failed({ reason: 'boom' }))),
      message(next),
      model(current => {
        expect(current.details).toEqual(expected)
      }),
    )
  })

  test('FailedLoadDetails keeps the reason', () => {
    story(
      update,
      given(withDetails(Details.Loading())),
      message(Message.FailedLoadDetails({ reason: 'load creds' })),
      model(current => {
        expect(current.details).toEqual(
          Details.Failed({ reason: 'load creds' }),
        )
      }),
      Command.expectNone(),
      expectNoOutMessage(),
    )
  })

  test('FailedLoadDetails replaces details that were loaded', () => {
    story(
      update,
      given(withDetails(loaded)),
      message(Message.FailedLoadDetails({ reason: 'load creds' })),
      model(current => {
        expect(current.details).toEqual(
          Details.Failed({ reason: 'load creds' }),
        )
      }),
    )
  })
})

describe('LoadDetails', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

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

  const withSummary = (
    database: TestDatabase,
    result: Effect.Effect<MessageStoreSummary, MessageStoreError>,
  ): TestDatabase => ({
    ...database,
    messages: { ...database.messages, summary: result },
  })

  const withNoCreds = (
    database: TestDatabase,
    creds: Effect.Effect<Option.Option<AuthCreds>, AuthStoreError>,
  ): TestDatabase => ({ ...database, auth: { ...database.auth, creds } })

  const runWith = (database: TestDatabase) =>
    LoadDetails().effect.pipe(
      Effect.provideService(
        Database._tag,
        Ref.makeUnsafe(Option.some(database)),
      ),
    )

  const readWithSummary = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* runWith(withSummary(database, Effect.succeed(summary)))
      }).pipe(Effect.scoped),
    )

  const stubStorage = (estimate: () => Promise<unknown>) => {
    vi.stubGlobal('navigator', { storage: { estimate } })
  }

  const completed = (maybeDatabaseBytes: Option.Option<number>) =>
    Message.CompletedLoadDetails({
      maybeAccount: Option.none(),
      messages: summary,
      maybeDatabaseBytes,
    })

  test('reads the message summary and no account when the credentials name none', async () => {
    stubStorage(() => Promise.resolve({ usage: 5, quota: 10 }))

    expect(await readWithSummary()).toEqual(completed(Option.none()))
  })

  test('reads what IndexedDB takes from the storage estimate', async () => {
    stubStorage(() =>
      Promise.resolve({
        usage: 5,
        quota: 10,
        usageDetails: { indexedDB: 12_345 },
      }),
    )

    expect(await readWithSummary()).toEqual(completed(Option.some(12_345)))
  })

  test('has no size when the estimate lacks the IndexedDB field', async () => {
    stubStorage(() =>
      Promise.resolve({ usage: 5, quota: 10, usageDetails: { caches: 7 } }),
    )

    expect(await readWithSummary()).toEqual(completed(Option.none()))
  })

  test('has no size when the IndexedDB field is not a number', async () => {
    stubStorage(() => Promise.resolve({ usageDetails: { indexedDB: 'a lot' } }))

    expect(await readWithSummary()).toEqual(completed(Option.none()))
  })

  test('has no size when the estimate is rejected', async () => {
    stubStorage(() => Promise.reject(new Error('denied')))

    expect(await readWithSummary()).toEqual(completed(Option.none()))
  })

  test('has no size when the estimate throws', async () => {
    stubStorage(() => {
      throw new Error('denied')
    })

    expect(await readWithSummary()).toEqual(completed(Option.none()))
  })

  test('has no size when the browser has no storage manager', async () => {
    vi.stubGlobal('navigator', {})

    expect(await readWithSummary()).toEqual(completed(Option.none()))
  })

  test('has no size without a navigator at all', async () => {
    vi.stubGlobal('navigator', undefined)

    expect(await readWithSummary()).toEqual(completed(Option.none()))
  })

  test('reads the account the stored credentials name', async () => {
    const creds: AuthCreds = {
      noiseKey: {
        publicKey: new Uint8Array(32),
        privateKey: new Uint8Array(32),
      },
      pairingEphemeralKeyPair: {
        publicKey: new Uint8Array(32),
        privateKey: new Uint8Array(32),
      },
      signedIdentityKey: {
        publicKey: new Uint8Array(32),
        privateKey: new Uint8Array(32),
      },
      signedPreKey: {
        keyId: 1,
        keyPair: {
          publicKey: new Uint8Array(32),
          privateKey: new Uint8Array(32),
        },
        signature: new Uint8Array(64),
      },
      registrationId: 4242,
      advSecretKey: new Uint8Array(32),
      nextPreKeyId: 1,
      firstUnuploadedPreKeyId: 1,
      signalIdentities: [],
      registered: true,
      processedHistoryMessages: [],
      accountSyncCounter: 0,
      me: { id: ME_ID, name: 'Ana García' },
    }

    stubStorage(() => Promise.resolve({}))

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.auth.saveCreds(creds)

        return yield* runWith(withSummary(database, Effect.succeed(summary)))
      }).pipe(Effect.scoped),
    )

    expect(result._tag).toBe('CompletedLoadDetails')
    expect(
      result._tag === 'CompletedLoadDetails'
        ? Option.map(result.maybeAccount, ({ meId }) => meId)
        : Option.none(),
    ).toEqual(Option.some(ME_ID))
  })

  test('counts the stored messages through the message store', async () => {
    stubStorage(() => Promise.resolve({}))

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase
        yield* database.messages.upsert([
          {
            key: { remoteJid: 'a@s.whatsapp.net', fromMe: false, id: '1' },
            timestamp: LINKED_AT,
            status: 0,
          },
          {
            key: { remoteJid: 'a@s.whatsapp.net', fromMe: true, id: '2' },
            timestamp: LINKED_AT + 60,
            status: 0,
          },
          {
            key: { remoteJid: 'b@s.whatsapp.net', fromMe: false, id: '3' },
            timestamp: LINKED_AT + 120,
            status: 0,
          },
        ])

        return yield* runWith(database)
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.CompletedLoadDetails({
        maybeAccount: Option.none(),
        messages: {
          messages: 3,
          chats: 2,
          oldest: LINKED_AT,
          newest: LINKED_AT + 120,
        },
        maybeDatabaseBytes: Option.none(),
      }),
    )
  })

  test('says the account is not open yet without a database', async () => {
    const result = await Effect.runPromise(
      LoadDetails().effect.pipe(
        Effect.provideService(Database._tag, Ref.makeUnsafe(Option.none())),
      ),
    )

    expect(result).toEqual(
      Message.FailedLoadDetails({ reason: 'The account is not open yet.' }),
    )
  })

  test('fails with the reason when the credentials cannot be read', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* runWith(
          withNoCreds(
            database,
            Effect.fail(new AuthStoreError({ reason: 'load creds' })),
          ),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(Message.FailedLoadDetails({ reason: 'load creds' }))
  })

  test('fails with the reason when the messages cannot be counted', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* runWith(
          withSummary(
            database,
            Effect.fail(new MessageStoreError({ reason: 'count messages' })),
          ),
        )
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(
      Message.FailedLoadDetails({ reason: 'count messages' }),
    )
  })

  test('fails with the defect instead of crashing the app', async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const database = yield* makeDatabase

        return yield* runWith(withSummary(database, Effect.die('disk gone')))
      }).pipe(Effect.scoped),
    )

    expect(result).toEqual(Message.FailedLoadDetails({ reason: 'disk gone' }))
  })
})
