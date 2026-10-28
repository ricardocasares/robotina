/**
 * The worker transports run in windows, dedicated workers and service
 * workers. The `DOM` library declares none of the worker-only globals and the
 * `WebWorker` library conflicts with it, so this module declares the few
 * members the transports use and narrows `unknown` values to them with type
 * guards.
 *
 * @module
 */

import { Predicate } from 'effect'

/** The `type` of the message that hands a `MessagePort` to a service worker. */
export const connectMessageType = '@robotina/ai-transformers/connect'

/** The `type` of the message the page sends to keep a service worker running. */
export const pingMessageType = '@robotina/ai-transformers/ping'

/** The members of `ServiceWorkerGlobalScope` the runner uses. */
export interface ServiceWorkerScope extends EventTarget {
  readonly skipWaiting: () => Promise<void>
  readonly clients: { readonly claim: () => Promise<void> }
}

/** Whether `value` is the global scope of a service worker. */
export const isServiceWorkerGlobalScope = (
  value: unknown,
): value is ServiceWorkerScope =>
  value instanceof EventTarget &&
  Predicate.hasProperty(value, 'skipWaiting') &&
  typeof value.skipWaiting === 'function' &&
  Predicate.hasProperty(value, 'clients') &&
  Predicate.hasProperty(value.clients, 'claim') &&
  typeof value.clients.claim === 'function'

/**
 * An event the browser lets a service worker prolong with `waitUntil` (the
 * `install`, `activate` and `message` events of a service worker).
 */
export interface ExtendableEventLike extends Event {
  readonly waitUntil: (promise: Promise<unknown>) => void
}

/** Whether `event` can be prolonged with `waitUntil`. */
export const isExtendableEvent = (event: Event): event is ExtendableEventLike =>
  Predicate.hasProperty(event, 'waitUntil') &&
  typeof event.waitUntil === 'function'

/** A `message` event delivered to a service worker. */
export interface ExtendableMessageEventLike extends ExtendableEventLike {
  readonly data: unknown
  readonly ports: ReadonlyArray<MessagePort>
}

/** Whether `event` is a service worker `message` event. */
export const isExtendableMessageEvent = (
  event: Event,
): event is ExtendableMessageEventLike =>
  isExtendableEvent(event) &&
  Predicate.hasProperty(event, 'data') &&
  Predicate.hasProperty(event, 'ports') &&
  Array.isArray(event.ports)

/** Whether `data` is the page-to-worker message with the given `type`. */
export const isMessageOfType = (data: unknown, type: string): boolean =>
  Predicate.hasProperty(data, 'type') && data.type === type
