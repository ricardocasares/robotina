import { Match, Option, Schema } from 'effect'
import { Submodel, Subscription, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Icon, Nav, Typography } from '@robotina/ui'

import type { DownloadBus } from '../../ai/download'
import type { EngineService, EngineState } from '../../ai/engine'
import type { Connectivity } from '../../domain/connectivity'
import { DEFAULT_KIND, ModelKind } from '../../domain/modelCatalogue'
import {
  type SettingsRoute,
  settingsModelsRouter,
  settingsWhatsAppRouter,
} from '../../route'
import type { DatabaseService } from '../../whatsapp/database'
import * as Models from './models/page'
import * as WhatsApp from './whatsapp/page'

/**
 * The settings area: a heading, a vertical `Nav` of sections and the page of
 * the current section beside it (below the `@3xl` container width the nav
 * stacks above the content). The sections are Models and WhatsApp, and the
 * route says which one is current.
 *
 * It is a Submodel. It folds the two pages, forwards their OutMessages as
 * its own (the root navigates, restarts the engine, unlinks and reconnects),
 * and lifts the Models page's Subscriptions.
 */

// DOMAIN

const Section = Schema.Literals(['Models', 'WhatsApp'])
type Section = typeof Section.Type

const SECTIONS: ReadonlyArray<Section> = Section.literals

const sectionOf = (route: SettingsRoute): Section =>
  Match.value(route).pipe(
    Match.withReturnType<Section>(),
    Match.tag('Settings', 'SettingsModels', () => 'Models'),
    Match.tag('SettingsWhatsApp', () => 'WhatsApp'),
    Match.exhaustive,
  )

// MODEL

export const Model = Schema.Struct({
  models: Models.Model,
  whatsapp: WhatsApp.Model,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  models: Models.init(),
  whatsapp: WhatsApp.init(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotModelsMessage: { message: Models.Message },
  GotWhatsAppMessage: { message: WhatsApp.Message },
})
export type Message = typeof Message.Type

/** What the root must act on: a Models tab was chosen, the engine should start again, the account should be unlinked, or the connection should come back. */
export const OutMessage = defineTaggedUnion({
  RequestedKind: { kind: ModelKind },
  RequestedEngineRestart: {},
  RequestedUnlink: {},
  RequestedReconnect: {},
})
export type OutMessage = typeof OutMessage.Type

// UPDATE

type Requirements = EngineService | DownloadBus | DatabaseService

type UpdateReturn = Update.ReturnWithOutMessage<
  Model,
  Message,
  OutMessage,
  Requirements
>

const modelsFold = {
  read: (model: Model) => Option.some(model.models),
  write: (model: Model, nextModels: Models.Model): Model =>
    modifyFields(model, { models: () => nextModels }),
  toParentMessage: (message: Models.Message): Message =>
    Message.GotModelsMessage({ message }),
}

const foldModels = Update.foldChild({
  update: Models.update,
  ...modelsFold,
  toParentOutMessage: Models.OutMessage.match<OutMessage>({
    RequestedKind: ({ kind }) => OutMessage.RequestedKind({ kind }),
    RequestedEngineRestart: () => OutMessage.RequestedEngineRestart(),
  }),
})

const foldModelsRefresh = Update.foldChildStep({
  update: Models.refresh,
  ...modelsFold,
})

const whatsappFold = {
  read: (model: Model) => Option.some(model.whatsapp),
  write: (model: Model, nextWhatsApp: WhatsApp.Model): Model =>
    modifyFields(model, { whatsapp: () => nextWhatsApp }),
  toParentMessage: (message: WhatsApp.Message): Message =>
    Message.GotWhatsAppMessage({ message }),
}

const foldWhatsApp = Update.foldChild({
  update: WhatsApp.update,
  ...whatsappFold,
  toParentOutMessage: WhatsApp.OutMessage.match<OutMessage>({
    RequestedUnlink: () => OutMessage.RequestedUnlink(),
    RequestedReconnect: () => OutMessage.RequestedReconnect(),
  }),
})

const foldWhatsAppRefresh = Update.foldChildStep({
  update: WhatsApp.refresh,
  ...whatsappFold,
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotModelsMessage: ({ message: modelsMessage }) =>
      foldModels(model, modelsMessage),
    GotWhatsAppMessage: ({ message: whatsappMessage }) =>
      foldWhatsApp(model, whatsappMessage),
  })

/** Re-checks what the browser holds of every model. The root calls it when the engine becomes ready and when the area is entered while it is ready. */
export const refresh = (
  model: Model,
): Update.Return<Model, Message, Requirements> => foldModelsRefresh(model)

/** Reads the linked account's details again. The root calls it when the WhatsApp section is entered and when the account connects while it is shown. */
export const refreshWhatsApp = (
  model: Model,
): Update.Return<Model, Message, Requirements> => foldWhatsAppRefresh(model)

// SUBSCRIPTION

/** The Models page's download progress. */
export const subscriptions = Subscription.lift(Models.subscriptions)<
  Model,
  Message
>({
  read: model => Option.some(model.models),
  toParentMessage: message => Message.GotModelsMessage({ message }),
})

// VIEW

const sectionHref = (section: Section): string =>
  Match.value(section).pipe(
    Match.when('Models', () => settingsModelsRouter({ kind: DEFAULT_KIND })),
    Match.when('WhatsApp', () => settingsWhatsAppRouter()),
    Match.exhaustive,
  )

const sectionIcon = (section: Section): Html =>
  Match.value(section).pipe(
    Match.withReturnType<Html>(),
    Match.when('Models', () => Icon.cpu('')),
    Match.when('WhatsApp', () => Icon.smartphone('')),
    Match.exhaustive,
  )

const sectionNav = (current: Section, h: HtmlBuilder<Message>): Html =>
  Nav.view<Message, Section>(
    {
      items: SECTIONS,
      ariaLabel: 'Settings sections',
      orientation: 'vertical',
      toHref: sectionHref,
      isItemCurrent: section => section === current,
      itemToContent: section => [section],
      itemToIcon: sectionIcon,
    },
    h,
  )

/** `toLinkPage` sits at the top level, where Foldkit scopes a function to the boundary that passed it, so the link page keeps dispatching the root's Messages. */
export type ViewInputs = Readonly<{
  route: SettingsRoute
  engine: EngineState
  connectivity: Connectivity
  whatsapp: Omit<WhatsApp.ViewInputs, 'toLinkPage'>
  toLinkPage: () => Html
}>

const sectionPage = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Match.value(inputs.route).pipe(
    Match.withReturnType<Html>(),
    Match.tag('Settings', () => modelsPage(model, inputs, DEFAULT_KIND, h)),
    Match.tag('SettingsModels', ({ kind }) =>
      modelsPage(model, inputs, kind, h),
    ),
    Match.tag('SettingsWhatsApp', () =>
      h.submodel({
        slotId: 'whatsapp',
        model: model.whatsapp,
        view: WhatsApp.view,
        viewInputs: { ...inputs.whatsapp, toLinkPage: inputs.toLinkPage },
        toParentMessage: message => Message.GotWhatsAppMessage({ message }),
      }),
    ),
    Match.exhaustive,
  )

const modelsPage = (
  model: Model,
  { engine, connectivity }: ViewInputs,
  kind: ModelKind,
  h: HtmlBuilder<Message>,
): Html =>
  h.submodel({
    slotId: 'models',
    model: model.models,
    view: Models.view,
    viewInputs: { kind, engine, connectivity },
    toParentMessage: message => Message.GotModelsMessage({ message }),
  })

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.div(
      [h.Class('@container flex flex-col gap-6 p-4 md:p-6')],
      [
        h.div(
          [h.Class('flex flex-col gap-1')],
          [
            h.h1([h.Class(Typography.h4)], ['Settings']),
            h.p(
              [h.Class(Typography.muted)],
              [
                'Choose the models Robotina runs, link your WhatsApp, and see what this browser keeps.',
              ],
            ),
          ],
        ),
        h.div(
          [
            h.Class(
              'grid items-start gap-6 @3xl:grid-cols-[11rem_minmax(0,1fr)]',
            ),
          ],
          [
            sectionNav(sectionOf(inputs.route), h),
            sectionPage(model, inputs, h),
          ],
        ),
      ],
    ),
)
