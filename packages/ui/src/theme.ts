import { Effect, Option, Schema, type Stream } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Command, Dom, type Update } from 'foldkit'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { BrowserKeyValueStore } from '@effect/platform-browser'

/**
 * The colour-scheme preference: light, dark, or follow the system.
 *
 * The stylesheet switches themes on `<html data-theme="light|dark">`. This
 * module owns the preference (persisted in localStorage), tracks the system
 * scheme while the preference is `System`, and applies the resolved theme to
 * the document. Embed it in the application Model, fold its `update`, and
 * subscribe to `streamSystemTheme` (see the design app's root for the wiring).
 *
 * Put `NO_FLASH_SCRIPT` inline in the document `<head>` so the first paint
 * already carries the right attribute.
 */

// DOMAIN

export const Preference = Schema.Literals(['Light', 'Dark', 'System'])
export type Preference = typeof Preference.Type

export const Resolved = Schema.Literals(['Light', 'Dark'])
export type Resolved = typeof Resolved.Type

export const STORAGE_KEY = 'whatsabi:theme'
export const DARK_COLOR_SCHEME_QUERY = '(prefers-color-scheme: dark)'
export const ATTRIBUTE = 'data-theme'

const resolvedToAttributeValue = (theme: Resolved): string =>
  theme === 'Dark' ? 'dark' : 'light'

// MODEL

export const Model = Schema.Struct({
  preference: Preference,
  systemTheme: Resolved,
})
export type Model = typeof Model.Type

export const resolve = (model: Model): Resolved =>
  model.preference === 'System' ? model.systemTheme : model.preference

// FLAGS

export const Flags = Schema.Struct({
  preference: Preference,
  systemTheme: Resolved,
})
export type Flags = typeof Flags.Type

const readSystemTheme = (): Resolved =>
  window.matchMedia(DARK_COLOR_SCHEME_QUERY).matches ? 'Dark' : 'Light'

const defaultPreference = (): Preference => 'System'

export const readFlags: Effect.Effect<Flags> = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore
  const stored = yield* store.get(STORAGE_KEY)
  const preference = Option.fromNullishOr(stored).pipe(
    Option.filter(Schema.is(Preference)),
    Option.getOrElse(defaultPreference),
  )
  return Flags.make({ preference, systemTheme: readSystemTheme() })
}).pipe(
  Effect.catch(() =>
    Effect.sync(() =>
      Flags.make({
        preference: defaultPreference(),
        systemTheme: readSystemTheme(),
      }),
    ),
  ),
  Effect.provide(BrowserKeyValueStore.layerLocalStorage),
)

// MESSAGE

export const Message = defineMessageUnion({
  SelectedPreference: { preference: Preference },
  ChangedSystemTheme: { theme: Resolved },
  CompletedApplyTheme: {},
  CompletedSavePreference: {},
})
export type Message = typeof Message.Type

// COMMAND

export const ApplyTheme = Command.define('ApplyTheme', {
  args: { theme: Resolved },
  messages: [Message.CompletedApplyTheme],
  execute: ({ theme }) =>
    Effect.sync(() => {
      document.documentElement.setAttribute(
        ATTRIBUTE,
        resolvedToAttributeValue(theme),
      )
      return Message.CompletedApplyTheme()
    }),
})

export const SavePreference = Command.define('SavePreference', {
  args: { preference: Preference },
  messages: [Message.CompletedSavePreference],
  execute: ({ preference }) =>
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore
      yield* store.set(STORAGE_KEY, preference)
      return Message.CompletedSavePreference()
    }).pipe(
      Effect.catch(() => Effect.succeed(Message.CompletedSavePreference())),
      Effect.provide(BrowserKeyValueStore.layerLocalStorage),
    ),
})

// INIT

export const init = (flags: Flags): Update.Return<Model, Message> => {
  const model: Model = {
    preference: flags.preference,
    systemTheme: flags.systemTheme,
  }
  return { model, commands: [ApplyTheme({ theme: resolve(model) })] }
}

// UPDATE

/** Applies a chosen preference: the Model, the document and storage. A parent
 *  invokes it through `Update.foldChild` (a theme menu's selection, say)
 *  instead of constructing this module's Messages. */
export const selectPreference = (
  model: Model,
  preference: Preference,
): Update.Return<Model, Message> => {
  const nextModel = modifyFields(model, { preference: () => preference })
  return {
    model: nextModel,
    commands: [
      ApplyTheme({ theme: resolve(nextModel) }),
      SavePreference({ preference }),
    ],
  }
}

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    SelectedPreference: ({ preference }) => selectPreference(model, preference),

    ChangedSystemTheme: ({ theme }) => {
      const nextModel = modifyFields(model, { systemTheme: () => theme })
      return {
        model: nextModel,
        commands: [ApplyTheme({ theme: resolve(nextModel) })],
      }
    },

    CompletedApplyTheme: () => ({ model }),

    CompletedSavePreference: () => ({ model }),
  })

// SUBSCRIPTION

/** Emits the system scheme now and on every change. Subscribe while the
 *  preference is `System`; the design app shows the `Subscription.make` entry. */
export const streamSystemTheme = (): Stream.Stream<Message> =>
  Dom.streamFromMediaQuery({
    query: DARK_COLOR_SCHEME_QUERY,
    mapMatches: isDark =>
      Message.ChangedSystemTheme({ theme: isDark ? 'Dark' : 'Light' }),
  })

// DOCUMENT

/** Inline this in `<head>` before the stylesheet so the first paint has the
 *  resolved theme. It reads the same storage key and media query as `readFlags`. */
export const NO_FLASH_SCRIPT = `(function(){try{var p=localStorage.getItem('${STORAGE_KEY}');var d=p==='Dark'||(p!=='Light'&&matchMedia('${DARK_COLOR_SCHEME_QUERY}').matches);document.documentElement.setAttribute('${ATTRIBUTE}',d?'dark':'light')}catch(e){}})()`
