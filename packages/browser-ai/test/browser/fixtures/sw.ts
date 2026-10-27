import { runServiceWorker } from '../../../src/TransformersWorkerRunner'
import {
  isExtendableMessageEvent,
  isMessageOfType,
  pingMessageType,
} from '../../../src/internal/globals'
import { layer } from './fakeClient'

// Counts the keep-alive pings the page sends; the fake reports the count
// through `tokenize` of the `__stats__` model. The listener is registered
// during the first evaluation of the script, as a service worker requires.
let pings = 0
globalThis.addEventListener('message', (event: Event) => {
  if (
    isExtendableMessageEvent(event) &&
    isMessageOfType(event.data, pingMessageType)
  ) {
    pings += 1
  }
})

// A healthy worker writes nothing to its console; the tests read the count.
let logged = 0
for (const level of ['log', 'info', 'warn', 'error'] as const) {
  const original = console[level]
  console[level] = (...args: Array<unknown>): void => {
    logged += 1
    original.apply(console, args)
  }
}

runServiceWorker(layer({ extra: () => pings, logged: () => logged }), {
  skipWaiting: true,
  claimClients: true,
})
