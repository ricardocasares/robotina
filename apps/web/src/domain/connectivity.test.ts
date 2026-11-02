import { Effect, Fiber, Schema, Stream } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  Connectivity,
  fromNavigator,
  isOnline,
  readConnectivity,
  streamConnectivity,
} from './connectivity'

const CONNECTION_EVENTS: Array<string> = ['online', 'offline']

/**
 * Runs `streamConnectivity` until it has emitted `count` values and resolves
 * only once its window listeners are registered, so an event dispatched
 * afterwards cannot be missed.
 */
const collectNext = async (count: number) => {
  const addListener = vi.spyOn(window, 'addEventListener')
  addListener.mockClear()
  const fiber = Effect.runFork(
    streamConnectivity().pipe(Stream.take(count), Stream.runCollect),
  )
  await vi.waitFor(() => {
    expect(addListener.mock.calls.map(([type]) => type)).toEqual(
      expect.arrayContaining(CONNECTION_EVENTS),
    )
  })
  return fiber
}

describe('fromNavigator', () => {
  test('a browser that says it is online is Online', () => {
    expect(fromNavigator(true)).toBe('Online')
  })

  test('a browser that says it is offline is Offline', () => {
    expect(fromNavigator(false)).toBe('Offline')
  })
})

describe('isOnline', () => {
  test('is true for Online', () => {
    expect(isOnline('Online')).toBe(true)
  })

  test('is false for Offline', () => {
    expect(isOnline('Offline')).toBe(false)
  })

  test('agrees with fromNavigator in both directions', () => {
    expect(isOnline(fromNavigator(true))).toBe(true)
    expect(isOnline(fromNavigator(false))).toBe(false)
  })
})

describe('Connectivity schema', () => {
  test.each(['Online', 'Offline'])('accepts %s', value => {
    expect(Schema.decodeUnknownSync(Connectivity)(value)).toBe(value)
  })

  test.each(['online', 'Unknown', ''])('rejects "%s"', value => {
    expect(() => Schema.decodeUnknownSync(Connectivity)(value)).toThrow()
  })
})

describe('readConnectivity', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('is Online when navigator.onLine is true', () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    expect(Effect.runSync(readConnectivity)).toBe('Online')
  })

  test('is Offline when navigator.onLine is false', () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false)
    expect(Effect.runSync(readConnectivity)).toBe('Offline')
  })

  test('reads the browser each time it runs, not once at import', () => {
    const onLine = vi.spyOn(window.navigator, 'onLine', 'get')
    onLine.mockReturnValue(true)
    expect(Effect.runSync(readConnectivity)).toBe('Online')
    onLine.mockReturnValue(false)
    expect(Effect.runSync(readConnectivity)).toBe('Offline')
  })
})

describe('streamConnectivity', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test('emits Offline when the window goes offline', async () => {
    const fiber = await collectNext(1)
    window.dispatchEvent(new Event('offline'))
    expect(await Effect.runPromise(Fiber.join(fiber))).toStrictEqual([
      'Offline',
    ])
  })

  test('emits Online when the window comes back online', async () => {
    const fiber = await collectNext(1)
    window.dispatchEvent(new Event('online'))
    expect(await Effect.runPromise(Fiber.join(fiber))).toStrictEqual(['Online'])
  })

  test('emits every change in the order it happens', async () => {
    const fiber = await collectNext(3)
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('offline'))
    expect(await Effect.runPromise(Fiber.join(fiber))).toStrictEqual([
      'Offline',
      'Online',
      'Offline',
    ])
  })

  test('keeps the order when the same change repeats between the others', async () => {
    const fiber = await collectNext(4)
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('offline'))
    window.dispatchEvent(new Event('online'))
    expect(await Effect.runPromise(Fiber.join(fiber))).toStrictEqual([
      'Online',
      'Online',
      'Offline',
      'Online',
    ])
  })

  test('emits nothing until the connection changes', async () => {
    const fiber = await collectNext(1)
    expect(fiber.pollUnsafe()).toBeUndefined()
    window.dispatchEvent(new Event('offline'))
    await Effect.runPromise(Fiber.join(fiber))
  })

  test('takes the verdict from the event, not from navigator.onLine', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true)
    const fiber = await collectNext(1)
    window.dispatchEvent(new Event('offline'))
    expect(await Effect.runPromise(Fiber.join(fiber))).toStrictEqual([
      'Offline',
    ])
  })

  test('is a fresh listener for each run', async () => {
    const first = await collectNext(1)
    window.dispatchEvent(new Event('offline'))
    expect(await Effect.runPromise(Fiber.join(first))).toStrictEqual([
      'Offline',
    ])
    const second = await collectNext(1)
    window.dispatchEvent(new Event('online'))
    expect(await Effect.runPromise(Fiber.join(second))).toStrictEqual([
      'Online',
    ])
  })

  test('stops listening once its consumer is done', async () => {
    const received: Array<Connectivity> = []
    const addListener = vi.spyOn(window, 'addEventListener')
    const fiber = Effect.runFork(
      streamConnectivity().pipe(
        Stream.runForEach(connectivity =>
          Effect.sync(() => {
            received.push(connectivity)
          }),
        ),
      ),
    )
    await vi.waitFor(() => {
      expect(addListener.mock.calls.map(([type]) => type)).toEqual(
        expect.arrayContaining(CONNECTION_EVENTS),
      )
    })
    window.dispatchEvent(new Event('offline'))
    await vi.waitFor(() => {
      expect(received).toStrictEqual(['Offline'])
    })
    await Effect.runPromise(Fiber.interrupt(fiber))
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('offline'))
    expect(received).toStrictEqual(['Offline'])
  })
})
