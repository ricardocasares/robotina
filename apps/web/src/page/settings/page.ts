import { Match, Option, Schema } from 'effect'
import { Submodel, Subscription, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Icon, Nav, Typography } from '@robotina/ui'

import type { DownloadBus } from '../../ai/download'
import type { EngineService } from '../../ai/engine'
import { DEFAULT_KIND } from '../../domain/modelCatalogue'
import { settingsModelsRouter } from '../../route'
import * as Models from './models/page'

/**
 * The settings area: a heading, a vertical `Nav` of sections and the page of
 * the current section beside it (below the `@3xl` container width the nav
 * stacks above the content). Models is the only section so far, so the nav
 * always marks it current.
 *
 * It is a Submodel. It folds the Models page, forwards that page's
 * OutMessages unchanged (the root navigates and restarts the engine), and
 * lifts its Subscriptions.
 */

// DOMAIN

const Section = Schema.Literals(['Models'])
type Section = typeof Section.Type

const SECTIONS: ReadonlyArray<Section> = Section.literals

// MODEL

export const Model = Schema.Struct({
  models: Models.Model,
})
export type Model = typeof Model.Type

export const init = (): Model => ({ models: Models.init() })

// MESSAGE

export const Message = defineMessageUnion({
  GotModelsMessage: { message: Models.Message },
})
export type Message = typeof Message.Type

/** What the root must act on: a tab was chosen, or the engine should start again. */
export const OutMessage = Models.OutMessage
export type OutMessage = Models.OutMessage

// UPDATE

type Requirements = EngineService | DownloadBus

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
  toParentOutMessage: (outMessage: Models.OutMessage) => outMessage,
})

const foldModelsRefresh = Update.foldChildStep({
  update: Models.refresh,
  ...modelsFold,
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotModelsMessage: ({ message: modelsMessage }) =>
      foldModels(model, modelsMessage),
  })

/** Re-checks what the browser holds of every model. The root calls it when the engine becomes ready and when the area is entered while it is ready. */
export const refresh = (
  model: Model,
): Update.Return<Model, Message, Requirements> => foldModelsRefresh(model)

// SUBSCRIPTION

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
    Match.exhaustive,
  )

const sectionIcon = (section: Section): Html =>
  Match.value(section).pipe(
    Match.withReturnType<Html>(),
    Match.when('Models', () => Icon.cpu('')),
    Match.exhaustive,
  )

const sectionNav = (h: HtmlBuilder<Message>): Html =>
  Nav.view<Message, Section>(
    {
      items: SECTIONS,
      ariaLabel: 'Settings sections',
      orientation: 'vertical',
      toHref: sectionHref,
      isItemCurrent: () => true,
      itemToContent: section => [section],
      itemToIcon: sectionIcon,
    },
    h,
  )

export type ViewInputs = Models.ViewInputs

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, viewInputs, h) =>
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
                'Choose the models Robotina runs and see what this browser keeps for them.',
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
            sectionNav(h),
            h.submodel({
              slotId: 'models',
              model: model.models,
              view: Models.view,
              viewInputs,
              toParentMessage: message => Message.GotModelsMessage({ message }),
            }),
          ],
        ),
      ],
    ),
)
