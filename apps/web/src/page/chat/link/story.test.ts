import { Array, Effect, Fiber, Option, Ref, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import {
  Command,
  expectNoOutMessage,
  expectOutMessage,
  given,
  message,
  model,
  story,
} from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { SendError } from '@robotina/whatsapp'

import { ConnectionSnapshot } from '../../../domain/session'
import { Session } from '../../../whatsapp/session'
import {
  CopyPairingCode,
  CopyStatus,
  Message,
  type Model,
  OutMessage,
  PairingCode,
  QR_LIFETIME_FIRST_SECONDS,
  QR_LIFETIME_NEXT_SECONDS,
  QrDisplay,
  RequestPairingCode,
  informConnecting,
  informPairing,
  init,
  receiveQrCode,
  subscriptions,
  update,
} from './page'

const QR_DATA = '2@ref,publicKey,identityKey,advSecret'

const TYPED_NUMBER = '+54 9 11 1234-5678'

const DIGITS = '5491112345678'

const CODE = 'WXYZ1234'

const withQr = (secondsRemaining: number, index = 0): Model =>
  modifyFields(init(), {
    qr: () =>
      QrDisplay.Showing({
        data: QR_DATA,
        index,
        secondsRemaining,
        lifetimeSeconds:
          index === 0 ? QR_LIFETIME_FIRST_SECONDS : QR_LIFETIME_NEXT_SECONDS,
      }),
  })

const withPairingCode = (pairingCode: PairingCode): Model =>
  modifyFields(init(), { pairingCode: () => pairingCode })

const typed = (value: string): Message => Message.UpdatedPhoneNumber({ value })

const commandNames = (commands: ReadonlyArray<{ name: string }> | undefined) =>
  Array.map(commands ?? [], command => command.name)

describe('init', () => {
  test('waits for a code, has no pairing code and keeps the phone panel closed', () => {
    const initial = init()

    expect(initial.qr).toEqual(QrDisplay.Waiting())
    expect(initial.pairingCode).toEqual(PairingCode.Idle())
    expect(initial.copyStatus).toEqual(CopyStatus.Idle())
    expect(initial.phoneNumber).toEqual({ _tag: 'NotValidated', value: '' })
    expect(initial.isPhonePanelOpen).toBe(false)
  })
})

describe('QR codes', () => {
  test('the first code of a connection lives a minute, the later ones twenty seconds', () => {
    const first = receiveQrCode(init(), 'first')
    const second = receiveQrCode(first.model, 'second')
    const third = receiveQrCode(second.model, 'third')

    expect(first.model.qr).toEqual(
      QrDisplay.Showing({
        data: 'first',
        index: 0,
        secondsRemaining: 60,
        lifetimeSeconds: 60,
      }),
    )
    expect(second.model.qr).toEqual(
      QrDisplay.Showing({
        data: 'second',
        index: 1,
        secondsRemaining: 20,
        lifetimeSeconds: 20,
      }),
    )
    expect(third.model.qr).toEqual(
      QrDisplay.Showing({
        data: 'third',
        index: 2,
        secondsRemaining: 20,
        lifetimeSeconds: 20,
      }),
    )
    expect(first.commands).toBeUndefined()
  })

  test('a new code restarts the countdown of the one before it', () => {
    const next = receiveQrCode(withQr(3, 1), 'fresh')

    expect(next.model.qr).toEqual(
      QrDisplay.Showing({
        data: 'fresh',
        index: 2,
        secondsRemaining: 20,
        lifetimeSeconds: 20,
      }),
    )
  })

  test('every tick takes a second off the countdown', () => {
    story(
      update,
      given(withQr(60)),
      message(Message.Ticked()),
      model(current => {
        expect(current.qr).toEqual(
          QrDisplay.Showing({
            data: QR_DATA,
            index: 0,
            secondsRemaining: 59,
            lifetimeSeconds: 60,
          }),
        )
      }),
      message(Message.Ticked()),
      model(current => {
        expect(
          current.qr._tag === 'Showing' && current.qr.secondsRemaining,
        ).toBe(58)
      }),
      Command.expectNone(),
    )
  })

  test('the countdown stops at zero and leaves the model alone from then on', () => {
    const atOne = withQr(1)
    const atZero = update(atOne, Message.Ticked()).model

    expect(atZero.qr._tag === 'Showing' && atZero.qr.secondsRemaining).toBe(0)

    story(
      update,
      given(atZero),
      message(Message.Ticked()),
      model(current => {
        expect(current).toBe(atZero)
      }),
      Command.expectNone(),
    )
  })

  test('a tick while no code shows changes nothing', () => {
    const start = init()

    story(
      update,
      given(start),
      message(Message.Ticked()),
      model(current => {
        expect(current).toBe(start)
      }),
    )
  })
})

describe('Refresh', () => {
  test('asks the parent for a new connection and changes nothing itself', () => {
    const start = withQr(12)

    story(
      update,
      given(start),
      message(Message.ClickedRefresh()),
      expectOutMessage(OutMessage.RequestedRefresh()),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })

  test('other messages emit no OutMessage', () => {
    story(
      update,
      given(withQr(12)),
      message(Message.Ticked()),
      expectNoOutMessage(),
    )
  })
})

describe('informConnecting', () => {
  test('puts the QR back to waiting for the new connection', () => {
    const result = informConnecting(withQr(5, 3))

    expect(result.model.qr).toEqual(QrDisplay.Waiting())
    expect(result.commands).toBeUndefined()
  })

  test.each([
    ['requested', PairingCode.Requesting({ phoneNumber: DIGITS })],
    ['issued', PairingCode.Issued({ phoneNumber: DIGITS, code: CODE })],
    ['refused', PairingCode.Failed({ phoneNumber: DIGITS, reason: 'nope' })],
  ])('renews a pairing code that was %s, keeping the number', (_, pairing) => {
    const result = informConnecting(withPairingCode(pairing))

    expect(result.model.pairingCode).toEqual(
      PairingCode.Renewing({ phoneNumber: DIGITS }),
    )
    expect(result.commands).toBeUndefined()
  })

  test.each([
    ['idle', PairingCode.Idle()],
    ['already renewing', PairingCode.Renewing({ phoneNumber: DIGITS })],
  ])('leaves a pairing code that is %s as it is', (_, pairing) => {
    expect(
      informConnecting(withPairingCode(pairing)).model.pairingCode,
    ).toEqual(pairing)
  })

  test('forgets that the old code was copied', () => {
    const copied = modifyFields(
      withPairingCode(PairingCode.Issued({ phoneNumber: DIGITS, code: CODE })),
      { copyStatus: () => CopyStatus.Copied() },
    )

    expect(informConnecting(copied).model.copyStatus).toEqual(CopyStatus.Idle())
  })

  test('keeps what the person typed', () => {
    const typedModel = update(init(), typed(TYPED_NUMBER)).model

    expect(informConnecting(typedModel).model.phoneNumber).toEqual(
      typedModel.phoneNumber,
    )
  })
})

describe('informPairing', () => {
  test('asks again for the code that was being renewed', () => {
    const result = informPairing(
      withPairingCode(PairingCode.Renewing({ phoneNumber: DIGITS })),
    )

    expect(result.model.pairingCode).toEqual(
      PairingCode.Requesting({ phoneNumber: DIGITS }),
    )
    expect(commandNames(result.commands)).toEqual([RequestPairingCode.name])
    expect(result.commands?.[0]).toMatchObject({
      args: { phoneNumber: DIGITS },
    })
  })

  test('the renewed code is issued when the request succeeds', () => {
    story(
      update,
      given(
        informPairing(
          withPairingCode(PairingCode.Renewing({ phoneNumber: DIGITS })),
        ).model,
      ),
      message(
        Message.SucceededRequestPairingCode({
          phoneNumber: DIGITS,
          code: CODE,
        }),
      ),
      model(current => {
        expect(current.pairingCode).toEqual(
          PairingCode.Issued({ phoneNumber: DIGITS, code: CODE }),
        )
      }),
    )
  })

  test.each([
    ['idle', PairingCode.Idle()],
    ['requested', PairingCode.Requesting({ phoneNumber: DIGITS })],
    ['issued', PairingCode.Issued({ phoneNumber: DIGITS, code: CODE })],
    ['refused', PairingCode.Failed({ phoneNumber: DIGITS, reason: 'nope' })],
  ])('asks for nothing when the pairing code is %s', (_, pairing) => {
    const start = withPairingCode(pairing)
    const result = informPairing(start)

    expect(result.model).toBe(start)
    expect(result.commands).toBeUndefined()
  })
})

describe('Phone number', () => {
  test('accepts a number typed with the plus, spaces, dashes and parentheses', () => {
    expect(update(init(), typed(TYPED_NUMBER)).model.phoneNumber).toEqual({
      _tag: 'Valid',
      value: TYPED_NUMBER,
    })
    expect(update(init(), typed('(555) 123-4567')).model.phoneNumber._tag).toBe(
      'Valid',
    )
    expect(
      update(init(), typed('+1.555.123.4567')).model.phoneNumber._tag,
    ).toBe('Valid')
  })

  test.each([
    ['too short', '123'],
    ['six digits', '123 456'],
    ['too long', '1234567890123456'],
    ['not a number', 'call me'],
    ['digits mixed with letters', '555 123 abcd'],
  ])('rejects a number that is %s', (_, value) => {
    expect(update(init(), typed(value)).model.phoneNumber).toEqual({
      _tag: 'Invalid',
      value,
      errors: ['Use 7 to 15 digits, with the country code.'],
    })
  })

  test('accepts exactly seven and exactly fifteen digits', () => {
    expect(update(init(), typed('1234567')).model.phoneNumber._tag).toBe(
      'Valid',
    )
    expect(
      update(init(), typed('123456789012345')).model.phoneNumber._tag,
    ).toBe('Valid')
  })

  test('asks for a number when the field is emptied', () => {
    const emptied = update(
      update(init(), typed('123')).model,
      typed('  '),
    ).model

    expect(emptied.phoneNumber).toEqual({
      _tag: 'Invalid',
      value: '  ',
      errors: ['Enter the number your WhatsApp account uses.'],
    })
  })

  test('typing does not touch an issued code', () => {
    const issued = withPairingCode(
      PairingCode.Issued({ phoneNumber: DIGITS, code: CODE }),
    )

    expect(update(issued, typed('1')).model.pairingCode).toEqual(
      issued.pairingCode,
    )
  })
})

describe('Get code', () => {
  test('requests a code for the digits of a valid number', () => {
    story(
      update,
      given(init()),
      message(typed(TYPED_NUMBER)),
      message(Message.ClickedGetCode()),
      model(current => {
        expect(current.pairingCode).toEqual(
          PairingCode.Requesting({ phoneNumber: DIGITS }),
        )
      }),
      Command.expectExact(RequestPairingCode({ phoneNumber: DIGITS })),
      Command.resolve(
        RequestPairingCode,
        Message.SucceededRequestPairingCode({
          phoneNumber: DIGITS,
          code: CODE,
        }),
      ),
      model(current => {
        expect(current.pairingCode).toEqual(
          PairingCode.Issued({ phoneNumber: DIGITS, code: CODE }),
        )
        expect(current.copyStatus).toEqual(CopyStatus.Idle())
      }),
    )
  })

  test.each([
    ['nothing typed yet', init()],
    ['a number that is too short', update(init(), typed('123')).model],
  ])('does nothing for %s', (_, start) => {
    story(
      update,
      given(start),
      message(Message.ClickedGetCode()),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })

  test.each([
    ['requested', PairingCode.Requesting({ phoneNumber: DIGITS })],
    ['renewed', PairingCode.Renewing({ phoneNumber: DIGITS })],
  ])('does not ask twice while the code is being %s', (_, pairing) => {
    const start = modifyFields(update(init(), typed(TYPED_NUMBER)).model, {
      pairingCode: () => pairing,
    })

    story(
      update,
      given(start),
      message(Message.ClickedGetCode()),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })

  test('asks again after a refusal, and shows the reason in between', () => {
    story(
      update,
      given(update(init(), typed(TYPED_NUMBER)).model),
      message(Message.ClickedGetCode()),
      Command.resolve(
        RequestPairingCode,
        Message.FailedRequestPairingCode({
          phoneNumber: DIGITS,
          reason: 'Not ready to pair yet. Refresh and try again.',
        }),
      ),
      model(current => {
        expect(current.pairingCode).toEqual(
          PairingCode.Failed({
            phoneNumber: DIGITS,
            reason: 'Not ready to pair yet. Refresh and try again.',
          }),
        )
      }),
      message(Message.ClickedGetCode()),
      model(current => {
        expect(current.pairingCode).toEqual(
          PairingCode.Requesting({ phoneNumber: DIGITS }),
        )
      }),
      Command.expectExact(RequestPairingCode({ phoneNumber: DIGITS })),
      Command.resolve(
        RequestPairingCode,
        Message.SucceededRequestPairingCode({
          phoneNumber: DIGITS,
          code: CODE,
        }),
      ),
    )
  })

  test('a new request clears the copied mark of the code before it', () => {
    const start = modifyFields(update(init(), typed(TYPED_NUMBER)).model, {
      pairingCode: () =>
        PairingCode.Issued({ phoneNumber: '1', code: 'AAAABBBB' }),
      copyStatus: () => CopyStatus.Copied(),
    })

    story(
      update,
      given(start),
      message(Message.ClickedGetCode()),
      model(current => {
        expect(current.copyStatus).toEqual(CopyStatus.Idle())
      }),
      Command.resolve(
        RequestPairingCode,
        Message.FailedRequestPairingCode({ phoneNumber: DIGITS, reason: 'x' }),
      ),
    )
  })
})

describe('Stale results', () => {
  const requestingOther = withPairingCode(
    PairingCode.Requesting({ phoneNumber: '5555555' }),
  )

  test('a code for another number is ignored', () => {
    story(
      update,
      given(requestingOther),
      message(
        Message.SucceededRequestPairingCode({
          phoneNumber: DIGITS,
          code: CODE,
        }),
      ),
      model(current => {
        expect(current).toBe(requestingOther)
      }),
    )
  })

  test('a failure for another number is ignored', () => {
    story(
      update,
      given(requestingOther),
      message(
        Message.FailedRequestPairingCode({ phoneNumber: DIGITS, reason: 'x' }),
      ),
      model(current => {
        expect(current).toBe(requestingOther)
      }),
    )
  })

  test.each([
    ['idle', PairingCode.Idle()],
    ['renewing', PairingCode.Renewing({ phoneNumber: DIGITS })],
    ['issued', PairingCode.Issued({ phoneNumber: DIGITS, code: 'AAAABBBB' })],
  ])(
    'a result that arrives while the pairing code is %s is ignored',
    (_, pairing) => {
      const start = withPairingCode(pairing)

      story(
        update,
        given(start),
        message(
          Message.SucceededRequestPairingCode({
            phoneNumber: DIGITS,
            code: CODE,
          }),
        ),
        message(
          Message.FailedRequestPairingCode({
            phoneNumber: DIGITS,
            reason: 'x',
          }),
        ),
        model(current => {
          expect(current).toBe(start)
        }),
      )
    },
  )

  test('a result from before a refresh does not undo the renewal', () => {
    story(
      update,
      given(
        informConnecting(
          withPairingCode(PairingCode.Requesting({ phoneNumber: DIGITS })),
        ).model,
      ),
      message(
        Message.SucceededRequestPairingCode({
          phoneNumber: DIGITS,
          code: CODE,
        }),
      ),
      model(current => {
        expect(current.pairingCode).toEqual(
          PairingCode.Renewing({ phoneNumber: DIGITS }),
        )
      }),
    )
  })
})

describe('Copy', () => {
  const issued = withPairingCode(
    PairingCode.Issued({ phoneNumber: DIGITS, code: CODE }),
  )

  test('copies the issued code and says so', () => {
    story(
      update,
      given(issued),
      message(Message.ClickedCopyCode()),
      Command.expectExact(CopyPairingCode({ code: CODE })),
      Command.resolve(CopyPairingCode, Message.SucceededCopyPairingCode()),
      model(current => {
        expect(current.copyStatus).toEqual(CopyStatus.Copied())
      }),
    )
  })

  test('says so when the browser refuses', () => {
    story(
      update,
      given(issued),
      message(Message.ClickedCopyCode()),
      Command.resolve(CopyPairingCode, Message.FailedCopyPairingCode()),
      model(current => {
        expect(current.copyStatus).toEqual(CopyStatus.Failed())
      }),
    )
  })

  test('has nothing to copy until a code is issued', () => {
    const start = init()

    story(
      update,
      given(start),
      message(Message.ClickedCopyCode()),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })
})

describe('Phone panel', () => {
  test('opens and closes with the disclosure', () => {
    story(
      update,
      given(init()),
      message(Message.ToggledPhonePanel({ isOpen: true })),
      model(current => {
        expect(current.isPhonePanelOpen).toBe(true)
      }),
      message(Message.ToggledPhonePanel({ isOpen: false })),
      model(current => {
        expect(current.isPhonePanelOpen).toBe(false)
      }),
    )
  })
})

describe('countdown subscription', () => {
  const dependenciesOf = (current: Model) =>
    subscriptions.countdown.modelToDependencies(current)

  test('runs only while a code shows with seconds left', () => {
    expect(dependenciesOf(init()).isCountingDown).toBe(false)
    expect(dependenciesOf(withQr(60)).isCountingDown).toBe(true)
    expect(dependenciesOf(withQr(1)).isCountingDown).toBe(true)
    expect(dependenciesOf(withQr(0)).isCountingDown).toBe(false)
  })

  test('starts over for every new code', () => {
    const first = dependenciesOf(withQr(10, 0))
    const second = dependenciesOf(withQr(10, 1))

    expect(first.isCountingDown).toBe(true)
    expect(second.isCountingDown).toBe(true)
    expect(first.codeIndex).not.toBe(second.codeIndex)
    expect(dependenciesOf(init()).codeIndex).not.toBe(first.codeIndex)
  })

  test('emits nothing while it is not counting down', async () => {
    const collected = await Effect.runPromise(
      subscriptions.countdown
        .dependenciesToStream({ isCountingDown: false, codeIndex: 0 })
        .pipe(Stream.runCollect),
    )

    expect(collected).toEqual([])
  })

  test('ticks once a second, the first after a full second', async () => {
    const counts = await Effect.runPromise(
      Effect.gen(function* () {
        const seen = yield* Ref.make(0)
        const fiber = yield* subscriptions.countdown
          .dependenciesToStream({ isCountingDown: true, codeIndex: 0 })
          .pipe(
            Stream.tap(() => Ref.update(seen, count => count + 1)),
            Stream.take(3),
            Stream.runDrain,
            Effect.forkChild,
          )
        yield* Effect.yieldNow
        yield* TestClock.adjust('900 millis')
        const beforeFirstSecond = yield* Ref.get(seen)
        yield* TestClock.adjust('100 millis')
        const atFirstSecond = yield* Ref.get(seen)
        yield* TestClock.adjust('2 seconds')
        yield* Fiber.join(fiber)
        return [beforeFirstSecond, atFirstSecond, yield* Ref.get(seen)]
      }).pipe(Effect.provide(TestClock.layer())),
    )

    expect(counts).toEqual([0, 1, 3])
  })
})

describe('RequestPairingCode command', () => {
  const SNAPSHOT = ConnectionSnapshot.Pairing()

  const run = (
    maybeSession: Option.Option<{
      client: {
        requestPairingCode: (
          phoneNumber: string,
        ) => Effect.Effect<string, SendError>
      }
      snapshot: ConnectionSnapshot
    }>,
  ) =>
    Effect.runPromise(
      RequestPairingCode({ phoneNumber: DIGITS }).effect.pipe(
        Effect.provideService(Session._tag, Ref.makeUnsafe(maybeSession)),
      ),
    )

  const connectedTo = (
    requestPairingCode: (
      phoneNumber: string,
    ) => Effect.Effect<string, SendError>,
  ) => Option.some({ client: { requestPairingCode }, snapshot: SNAPSHOT })

  test('asks the connection for the code of the number and reports it', async () => {
    const asked: Array<string> = []

    const result = await run(
      connectedTo(phoneNumber => {
        asked.push(phoneNumber)
        return Effect.succeed(CODE)
      }),
    )

    expect(asked).toEqual([DIGITS])
    expect(result).toEqual(
      Message.SucceededRequestPairingCode({ phoneNumber: DIGITS, code: CODE }),
    )
  })

  test('says the connection is not ready when there is none', async () => {
    expect(await run(Option.none())).toEqual(
      Message.FailedRequestPairingCode({
        phoneNumber: DIGITS,
        reason: 'Not ready to pair yet. Refresh and try again.',
      }),
    )
  })

  test('gives the message of the error the client fails with', async () => {
    const result = await run(
      connectedTo(() =>
        Effect.fail(
          new SendError({
            reason: 'Protocol',
            detail: 'this device is already linked',
          }),
        ),
      ),
    )

    expect(result).toEqual(
      Message.FailedRequestPairingCode({
        phoneNumber: DIGITS,
        reason: 'Protocol: this device is already linked',
      }),
    )
  })

  test('catches a defect too', async () => {
    const result = await run(
      connectedTo(() => Effect.die(new Error('the socket blew up'))),
    )

    expect(result).toEqual(
      Message.FailedRequestPairingCode({
        phoneNumber: DIGITS,
        reason: 'the socket blew up',
      }),
    )
  })
})
