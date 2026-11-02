import { Match } from 'effect'
import { type Html, type HtmlBuilder, inertHtml as ih } from 'foldkit/html'

import { Icon, Menu, Theme } from '@robotina/ui'

import { Message } from './message'
import type { Model } from './model'

/** The colour-scheme menu in the top bar: Light, Dark or System. */
export const ThemeMenu = Menu.create<Theme.Preference>()

export const PREFERENCES: ReadonlyArray<Theme.Preference> = [
  'Light',
  'Dark',
  'System',
]

const preferenceIcon = (preference: Theme.Preference): Html =>
  Match.value(preference).pipe(
    Match.when('Light', () => Icon.sun('')),
    Match.when('Dark', () => Icon.moon('')),
    Match.when('System', () => Icon.monitor('')),
    Match.exhaustive,
  )

export const view = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: 'theme-menu',
    model: model.themeMenu,
    view: ThemeMenu.view,
    viewInputs: {
      items: PREFERENCES,
      itemToContent: preference =>
        ih.span(
          [ih.Class('flex items-center gap-2')],
          [preferenceIcon(preference), ih.span([], [preference])],
        ),
      buttonContent: preferenceIcon(model.theme.preference),
      buttonVariant: 'ghost',
      buttonSize: 'icon',
      ariaLabel: 'Theme',
      anchor: { placement: 'bottom-end', gap: 4 },
    },
    toParentMessage: message => Message.GotThemeMenuMessage({ message }),
  })
