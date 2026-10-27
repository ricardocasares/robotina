import { Schema } from 'effect'

import { Toast as ToastKit } from '@whatsabi/ui'

export const ToastAction = Schema.Literals(['Undo', 'Retry'])
export type ToastAction = typeof ToastAction.Type

export const Payload = Schema.Struct({
  title: Schema.String,
  maybeDescription: Schema.Option(Schema.String),
  maybeAction: Schema.Option(ToastAction),
})
export type Payload = typeof Payload.Type

export const Toast = ToastKit.make(Payload)
