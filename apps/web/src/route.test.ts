import { Array, Option } from 'effect'
import type { Url } from 'foldkit/url'
import { describe, expect, test } from 'vitest'

import { decode as decodeJid } from './domain/chatJid'
import { Target } from './domain/classifierFilter'
import { DEFAULT_KIND, MODEL_KINDS } from './domain/modelCatalogue'
import {
  AppRoute,
  chatFilteredHref,
  chatListHref,
  chatThreadRouter,
  defaultSettingsHref,
  homeRouter,
  settingsClassifierHistoryRouter,
  settingsClassifierNewRouter,
  settingsClassifierRouter,
  settingsClassifierTestsRouter,
  settingsClassifiersRouter,
  settingsModelsRouter,
  settingsRouter,
  settingsWhatsAppRouter,
  urlToAppRoute,
} from './route'

const makeUrl = (pathname: string, search?: string, hash?: string): Url => ({
  protocol: 'https:',
  host: 'robotina.localhost',
  port: Option.none(),
  pathname,
  search: search === undefined ? Option.none() : Option.some(search),
  hash: hash === undefined ? Option.none() : Option.some(hash),
})

describe('urlToAppRoute', () => {
  describe('known routes', () => {
    test('the root is Home', () => {
      expect(urlToAppRoute(makeUrl('/'))).toStrictEqual(AppRoute.Home())
    })

    test('/settings is Settings', () => {
      expect(urlToAppRoute(makeUrl('/settings'))).toStrictEqual(
        AppRoute.Settings(),
      )
    })

    test('/settings/models/language is the language tab', () => {
      expect(urlToAppRoute(makeUrl('/settings/models/language'))).toStrictEqual(
        AppRoute.SettingsModels({ kind: 'language' }),
      )
    })

    test('/settings/models/decision is the decision tab', () => {
      expect(urlToAppRoute(makeUrl('/settings/models/decision'))).toStrictEqual(
        AppRoute.SettingsModels({ kind: 'decision' }),
      )
    })

    test('/settings/whatsapp is the WhatsApp section', () => {
      expect(urlToAppRoute(makeUrl('/settings/whatsapp'))).toStrictEqual(
        AppRoute.SettingsWhatsApp(),
      )
    })

    test('a trailing slash does not change the route', () => {
      expect(urlToAppRoute(makeUrl('/settings/'))).toStrictEqual(
        AppRoute.Settings(),
      )
      expect(
        urlToAppRoute(makeUrl('/settings/models/decision/')),
      ).toStrictEqual(AppRoute.SettingsModels({ kind: 'decision' }))
    })

    test('a query string and a hash do not change the route', () => {
      expect(urlToAppRoute(makeUrl('/', 'source=pwa', 'top'))).toStrictEqual(
        AppRoute.Home(),
      )
      expect(urlToAppRoute(makeUrl('/settings', 'tab=models'))).toStrictEqual(
        AppRoute.Settings(),
      )
      expect(
        urlToAppRoute(makeUrl('/settings/models/decision', 'a=b', 'c')),
      ).toStrictEqual(AppRoute.SettingsModels({ kind: 'decision' }))
    })

    test('the host and the protocol do not matter', () => {
      const url: Url = {
        protocol: 'http:',
        host: 'localhost',
        port: Option.some('5173'),
        pathname: '/settings/models/language',
        search: Option.none(),
        hash: Option.none(),
      }
      expect(urlToAppRoute(url)).toStrictEqual(
        AppRoute.SettingsModels({ kind: 'language' }),
      )
    })
  })

  describe('addresses that are not routes', () => {
    test('an unknown model kind is NotFound, not a page with an empty tab', () => {
      expect(urlToAppRoute(makeUrl('/settings/models/other'))).toStrictEqual(
        AppRoute.NotFound({ path: '/settings/models/other' }),
      )
    })

    test('an unknown path is NotFound and keeps the path', () => {
      expect(urlToAppRoute(makeUrl('/nowhere'))).toStrictEqual(
        AppRoute.NotFound({ path: '/nowhere' }),
      )
    })

    test('a nested unknown path keeps the whole path', () => {
      expect(urlToAppRoute(makeUrl('/nowhere/at/all'))).toStrictEqual(
        AppRoute.NotFound({ path: '/nowhere/at/all' }),
      )
    })

    test('/settings/models without a kind is NotFound', () => {
      expect(urlToAppRoute(makeUrl('/settings/models'))).toStrictEqual(
        AppRoute.NotFound({ path: '/settings/models' }),
      )
    })

    test('a path below a tab is NotFound', () => {
      expect(
        urlToAppRoute(makeUrl('/settings/models/language/extra')),
      ).toStrictEqual(
        AppRoute.NotFound({ path: '/settings/models/language/extra' }),
      )
    })

    test('a path below /settings that is not the models area is NotFound', () => {
      expect(urlToAppRoute(makeUrl('/settings/profile'))).toStrictEqual(
        AppRoute.NotFound({ path: '/settings/profile' }),
      )
    })

    test('a path below the WhatsApp section is NotFound', () => {
      expect(urlToAppRoute(makeUrl('/settings/whatsapp/extra'))).toStrictEqual(
        AppRoute.NotFound({ path: '/settings/whatsapp/extra' }),
      )
    })

    test('the match is case sensitive', () => {
      expect(urlToAppRoute(makeUrl('/Settings'))).toStrictEqual(
        AppRoute.NotFound({ path: '/Settings' }),
      )
      expect(urlToAppRoute(makeUrl('/settings/models/Language'))).toStrictEqual(
        AppRoute.NotFound({ path: '/settings/models/Language' }),
      )
    })

    test('a kind with stray characters is NotFound', () => {
      expect(
        urlToAppRoute(makeUrl('/settings/models/decision%20')),
      ).toStrictEqual(
        AppRoute.NotFound({ path: '/settings/models/decision%20' }),
      )
    })

    test('NotFound carries the path without the query string', () => {
      expect(urlToAppRoute(makeUrl('/nowhere', 'a=b', 'c'))).toStrictEqual(
        AppRoute.NotFound({ path: '/nowhere' }),
      )
    })
  })

  test('every kind has its own tab address', () => {
    expect(
      Array.map(MODEL_KINDS, kind =>
        urlToAppRoute(makeUrl(`/settings/models/${kind}`)),
      ),
    ).toStrictEqual(
      Array.map(MODEL_KINDS, kind => AppRoute.SettingsModels({ kind })),
    )
  })
})

describe('routers', () => {
  test('homeRouter prints the root', () => {
    expect(homeRouter()).toBe('/')
  })

  test('settingsRouter prints /settings', () => {
    expect(settingsRouter()).toBe('/settings')
  })

  test('settingsModelsRouter prints the address of the language tab', () => {
    expect(settingsModelsRouter({ kind: 'language' })).toBe(
      '/settings/models/language',
    )
  })

  test('settingsModelsRouter prints the address of the decision tab', () => {
    expect(settingsModelsRouter({ kind: 'decision' })).toBe(
      '/settings/models/decision',
    )
  })

  test('settingsWhatsAppRouter prints the address of the WhatsApp section', () => {
    expect(settingsWhatsAppRouter()).toBe('/settings/whatsapp')
  })

  test('every printed address parses back to the route that printed it', () => {
    const printed: ReadonlyArray<readonly [string, AppRoute]> = [
      [homeRouter(), AppRoute.Home()],
      [settingsRouter(), AppRoute.Settings()],
      [settingsWhatsAppRouter(), AppRoute.SettingsWhatsApp()],
      ...Array.map(MODEL_KINDS, (kind): readonly [string, AppRoute] => [
        settingsModelsRouter({ kind }),
        AppRoute.SettingsModels({ kind }),
      ]),
    ]
    expect(
      Array.map(printed, ([path]) => urlToAppRoute(makeUrl(path))),
    ).toStrictEqual(Array.map(printed, ([, route]) => route))
  })
})

describe('defaultSettingsHref', () => {
  test('is the address of the language tab', () => {
    expect(defaultSettingsHref()).toBe('/settings/models/language')
  })

  test('is the tab of the default kind', () => {
    expect(defaultSettingsHref()).toBe(
      settingsModelsRouter({ kind: DEFAULT_KIND }),
    )
  })

  test('is an address the app routes to the default tab', () => {
    expect(urlToAppRoute(makeUrl(defaultSettingsHref()))).toStrictEqual(
      AppRoute.SettingsModels({ kind: DEFAULT_KIND }),
    )
  })

  test('is not the address of the Settings landing it stands for', () => {
    expect(defaultSettingsHref()).not.toBe(settingsRouter())
  })
})

describe('AppRoute', () => {
  test('matches every route exhaustively', () => {
    const describeRoute = (route: AppRoute): string =>
      AppRoute.match<string>(route, {
        Home: () => 'home',
        Settings: () => 'settings',
        SettingsModels: ({ kind }) => `models:${kind}`,
        SettingsWhatsApp: () => 'whatsapp',
        SettingsClassifiers: () => 'classifiers',
        SettingsClassifierNew: () => 'classifiers:new',
        SettingsClassifier: ({ id }) => `classifiers:${id}`,
        SettingsClassifierTests: ({ id }) => `classifiers:${id}:tests`,
        SettingsClassifierHistory: ({ id }) => `classifiers:${id}:history`,
        Chat: () => 'chat',
        ChatThread: ({ jid }) => `chat:${jid}`,
        NotFound: ({ path }) => `not found:${path}`,
      })

    expect(describeRoute(AppRoute.Home())).toBe('home')
    expect(describeRoute(AppRoute.Settings())).toBe('settings')
    expect(describeRoute(AppRoute.SettingsModels({ kind: 'decision' }))).toBe(
      'models:decision',
    )
    expect(describeRoute(AppRoute.SettingsWhatsApp())).toBe('whatsapp')
    expect(describeRoute(AppRoute.NotFound({ path: '/x' }))).toBe(
      'not found:/x',
    )
  })
})

describe('classifier routes', () => {
  test('/settings/classifiers is the list', () => {
    expect(urlToAppRoute(makeUrl('/settings/classifiers'))).toStrictEqual(
      AppRoute.SettingsClassifiers(),
    )
  })

  test('/settings/classifiers/new is the editor for a fresh classifier, never a classifier called new', () => {
    expect(urlToAppRoute(makeUrl('/settings/classifiers/new'))).toStrictEqual(
      AppRoute.SettingsClassifierNew(),
    )
  })

  test('/settings/classifiers/<id> is the editor of that classifier', () => {
    expect(
      urlToAppRoute(makeUrl('/settings/classifiers/7f3a-area')),
    ).toStrictEqual(AppRoute.SettingsClassifier({ id: '7f3a-area' }))
  })

  test('the addresses round-trip through their routers', () => {
    expect(settingsClassifiersRouter()).toBe('/settings/classifiers')
    expect(settingsClassifierNewRouter()).toBe('/settings/classifiers/new')
    expect(settingsClassifierRouter({ id: 'area' })).toBe(
      '/settings/classifiers/area',
    )
    expect(
      urlToAppRoute(makeUrl(settingsClassifierRouter({ id: 'area' }))),
    ).toStrictEqual(AppRoute.SettingsClassifier({ id: 'area' }))
  })

  test('/settings/classifiers/<id>/tests and /history are the classifier`s other tabs', () => {
    expect(
      urlToAppRoute(makeUrl('/settings/classifiers/area/tests')),
    ).toStrictEqual(AppRoute.SettingsClassifierTests({ id: 'area' }))
    expect(
      urlToAppRoute(makeUrl('/settings/classifiers/area/history')),
    ).toStrictEqual(AppRoute.SettingsClassifierHistory({ id: 'area' }))
    expect(settingsClassifierTestsRouter({ id: 'area' })).toBe(
      '/settings/classifiers/area/tests',
    )
    expect(settingsClassifierHistoryRouter({ id: 'area' })).toBe(
      '/settings/classifiers/area/history',
    )
  })

  test('any other path below a classifier is NotFound', () => {
    expect(
      urlToAppRoute(makeUrl('/settings/classifiers/area/other')),
    ).toStrictEqual(
      AppRoute.NotFound({ path: '/settings/classifiers/area/other' }),
    )
  })
})

describe('chat routes', () => {
  const jid = Option.getOrThrow(decodeJid('5491112345678@s.whatsapp.net'))
  const groupJid = Option.getOrThrow(decodeJid('120363001234567890@g.us'))

  test('/chat is the chat area with no chat open', () => {
    expect(urlToAppRoute(makeUrl('/chat'))).toStrictEqual(
      AppRoute.Chat({ classifier: Option.none(), target: Option.none() }),
    )
    expect(chatListHref()).toBe('/chat')
  })

  test('/chat?classifier=<id>&target=<key> is the list filtered to an answer', () => {
    const href = chatFilteredHref('area', Target.Label({ label: 'ventas' }))

    expect(href).toBe('/chat?classifier=area&target=label%3Aventas')
    expect(
      urlToAppRoute(makeUrl('/chat', '?classifier=area&target=label%3Aventas')),
    ).toStrictEqual(
      AppRoute.Chat({
        classifier: Option.some('area'),
        target: Option.some('label:ventas'),
      }),
    )
    expect(urlToAppRoute(makeUrl('/chat', '?classifier=area'))).toStrictEqual(
      AppRoute.Chat({ classifier: Option.some('area'), target: Option.none() }),
    )
  })

  test('/chat/<jid> opens that chat, for a person and for a group', () => {
    expect(
      urlToAppRoute(makeUrl('/chat/5491112345678@s.whatsapp.net')),
    ).toStrictEqual(AppRoute.ChatThread({ jid }))
    expect(
      urlToAppRoute(makeUrl('/chat/120363001234567890@g.us')),
    ).toStrictEqual(AppRoute.ChatThread({ jid: groupJid }))
  })

  test('the thread address round-trips through its router', () => {
    expect(urlToAppRoute(makeUrl(chatThreadRouter({ jid })))).toStrictEqual(
      AppRoute.ChatThread({ jid }),
    )
  })

  test('a malformed JID is not found rather than an empty chat', () => {
    expect(urlToAppRoute(makeUrl('/chat/not-a-jid'))).toStrictEqual(
      AppRoute.NotFound({ path: '/chat/not-a-jid' }),
    )
    expect(urlToAppRoute(makeUrl('/chat/123@example.com'))).toStrictEqual(
      AppRoute.NotFound({ path: '/chat/123@example.com' }),
    )
  })
})
