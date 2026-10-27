import { Duration, Effect, Match, Schema } from 'effect'
import { Command, Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Alert, Button, Icon } from '@whatsabi/ui'

// DOMAIN

const RECONNECT_DURATION = Duration.seconds(2)

const Connection = defineTaggedUnion({
  Offline: {},
  Reconnecting: {},
  Online: {},
})
type Connection = typeof Connection.Type

// MODEL

export const Model = Schema.Struct({ connection: Connection })
export type Model = typeof Model.Type

export const init = (): Model => ({ connection: Connection.Offline() })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedRetryConnection: {},
  ClickedSimulateOutage: {},
  CompletedWaitForReconnect: {},
})
export type Message = typeof Message.Type

// COMMAND

const WaitForReconnect = Command.define('WaitForReconnect', {
  messages: [Message.CompletedWaitForReconnect],
  execute: Effect.sleep(RECONNECT_DURATION).pipe(
    Effect.as(Message.CompletedWaitForReconnect()),
  ),
})

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedRetryConnection: () =>
      Connection.matchOrElse<Update.Return<Model, Message>>(
        model.connection,
        {
          Offline: () => ({
            model: modifyFields(model, {
              connection: () => Connection.Reconnecting(),
            }),
            commands: [WaitForReconnect()],
          }),
        },
        () => ({ model }),
      ),

    ClickedSimulateOutage: () => ({
      model: modifyFields(model, { connection: () => Connection.Offline() }),
    }),

    CompletedWaitForReconnect: () => ({
      model: modifyFields(model, { connection: () => Connection.Online() }),
    }),
  })

// VIEW

const WIDTH_CLASS_NAME = 'max-w-md'

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  Alert.view(
    {
      className: WIDTH_CLASS_NAME,
      icon: Icon.info(''),
      title: ['Messages are end-to-end encrypted'],
      description: ['Only you and the people in the chat can read them.'],
    },
    h,
  )

const variantsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full max-w-md flex-col gap-3')],
    [
      Alert.view(
        {
          icon: Icon.info(''),
          title: ['Your phone is linked'],
          description: ['Whatsabi stays connected while your phone is online.'],
        },
        h,
      ),
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['Could not read the QR code'],
          description: ['Hold your phone steady and try scanning again.'],
        },
        h,
      ),
    ],
  )

const layoutsDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex w-full max-w-md flex-col gap-3')],
    [
      Alert.view(
        {
          icon: Icon.circleCheck(''),
          title: ['Backup finished'],
          description: ['Your chats were saved a minute ago.'],
        },
        h,
      ),
      Alert.view({ title: ['Backup finished'] }, h),
      Alert.view({ description: ['Your chats were saved a minute ago.'] }, h),
      Alert.view(
        {
          role: 'status',
          icon: Icon.info(''),
          title: ['Syncing in the background'],
          description: ['This one is a polite status, not an alert.'],
        },
        h,
      ),
    ],
  )

const connectionAlert = (
  connection: Connection,
  h: HtmlBuilder<Message>,
): Html =>
  Connection.match<Html>(connection, {
    Offline: () =>
      Alert.view(
        {
          variant: 'destructive',
          className: WIDTH_CLASS_NAME,
          icon: Icon.triangleAlert(''),
          title: ['You are offline'],
          description: ['Messages will send when you reconnect.'],
          action: Button.view(
            {
              onClick: Message.ClickedRetryConnection(),
              size: 'xs',
              variant: 'outline',
              children: ['Retry'],
            },
            h,
          ),
        },
        h,
      ),
    Reconnecting: () =>
      Alert.view(
        {
          role: 'status',
          className: WIDTH_CLASS_NAME,
          icon: Icon.loaderCircle('animate-spin'),
          title: ['Reconnecting'],
          description: ['Looking for your phone.'],
        },
        h,
      ),
    Online: () =>
      Alert.view(
        {
          role: 'status',
          className: WIDTH_CLASS_NAME,
          icon: Icon.circleCheck(''),
          title: ['Back online'],
          description: ['Three queued messages were sent.'],
          action: Button.view(
            {
              onClick: Message.ClickedSimulateOutage(),
              size: 'xs',
              variant: 'ghost',
              children: ['Go offline'],
            },
            h,
          ),
        },
        h,
      ),
  })

const connectionDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  connectionAlert(model.connection, h)

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Alert.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('variants', () => variantsDemo(h)),
      Match.when('layouts', () => layoutsDemo(h)),
      Match.when('connection', () => connectionDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
