import { Duration, Effect, Match, Schema } from 'effect'
import { Command, Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Button, Icon, Spinner } from '@whatsabi/ui'

// DOMAIN

const SYNC_DURATION = Duration.seconds(2)

const SyncStatus = defineTaggedUnion({
  Idle: {},
  Syncing: {},
  Synced: {},
})
type SyncStatus = typeof SyncStatus.Type

// MODEL

export const Model = Schema.Struct({ syncStatus: SyncStatus })
export type Model = typeof Model.Type

export const init = (): Model => ({ syncStatus: SyncStatus.Idle() })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedSyncContacts: {},
  CompletedWaitForSync: {},
})
export type Message = typeof Message.Type

// COMMAND

const WaitForSync = Command.define('WaitForSync', {
  messages: [Message.CompletedWaitForSync],
  execute: Effect.sleep(SYNC_DURATION).pipe(
    Effect.as(Message.CompletedWaitForSync()),
  ),
})

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedSyncContacts: () =>
      SyncStatus.matchOrElse<Update.Return<Model, Message>>(
        model.syncStatus,
        { Syncing: () => ({ model }) },
        () => ({
          model: modifyFields(model, {
            syncStatus: () => SyncStatus.Syncing(),
          }),
          commands: [WaitForSync()],
        }),
      ),

    CompletedWaitForSync: () => ({
      model: modifyFields(model, { syncStatus: () => SyncStatus.Synced() }),
    }),
  })

// VIEW

const basicDemo = (h: HtmlBuilder<Message>): Html => Spinner.view({}, h)

const sizesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-6')],
    [
      Spinner.view({ size: 'sm' }, h),
      Spinner.view({}, h),
      Spinner.view({ size: 'lg' }, h),
      Spinner.view({ className: 'size-8 text-muted-foreground' }, h),
    ],
  )

const statusDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-2 text-xs/relaxed')],
    [
      Spinner.view({ size: 'sm', label: 'Connecting to WhatsApp' }, h),
      h.span([h.Class('text-muted-foreground')], ['Connecting to WhatsApp…']),
    ],
  )

const syncButton = (syncStatus: SyncStatus, h: HtmlBuilder<Message>): Html =>
  SyncStatus.match<Html>(syncStatus, {
    Idle: () =>
      Button.view(
        {
          onClick: Message.ClickedSyncContacts(),
          variant: 'outline',
          children: ['Sync contacts'],
        },
        h,
      ),
    Syncing: () =>
      Button.view(
        {
          isDisabled: true,
          variant: 'outline',
          children: [Spinner.view({}, h), 'Syncing…'],
        },
        h,
      ),
    Synced: () =>
      Button.view(
        {
          onClick: Message.ClickedSyncContacts(),
          variant: 'outline',
          children: [Icon.check(''), 'Synced 128 contacts'],
        },
        h,
      ),
  })

const syncDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  syncButton(model.syncStatus, h)

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Spinner.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('sizes', () => sizesDemo(h)),
      Match.when('status', () => statusDemo(h)),
      Match.when('sync', () => syncDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
