import { Option } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import * as ClassificationRun from '../../domain/classificationRun'
import { type Classifier, Kind } from '../../domain/classifier'
import {
  LoadAnswers,
  Message,
  type Model,
  Reading,
  Results,
  init,
  refresh,
  update,
} from './page'

const { DEFAULT_RANGE } = ClassificationRun

const ALL = ClassificationRun.Range.All()

const urgent: Classifier = {
  id: 'urgent',
  name: 'Urgente',
  question: 'Does message need an answer today?',
  kind: Kind.YesNo({
    maybeYes: Option.none<string>(),
    maybeNo: Option.none<string>(),
  }),
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version: 1,
  updatedAt: 1_700_000_000,
}

const answers: ReadonlyArray<ClassificationRun.Answers> = [
  {
    classifierId: 'urgent',
    buckets: [
      { label: 'yes', count: 4 },
      { label: 'no', count: 6 },
    ],
  },
]

const loaded = Results.Loaded({ classifiers: [urgent], answers })

const shown: Model = modifyFields(init(), { results: () => loaded })

const completed = (range: ClassificationRun.Range = DEFAULT_RANGE) =>
  Message.CompletedLoadAnswers({ range, classifiers: [urgent], answers })

const reading = (current: Model): Reading => current.reading

describe('reading the answers', () => {
  test('starts with nothing read and no read out', () => {
    const fresh = init()

    expect(fresh.range).toStrictEqual(DEFAULT_RANGE)
    expect(fresh.results).toStrictEqual(Results.Loading())
    expect(reading(fresh)).toStrictEqual(Reading.Idle())
  })

  test('refresh reads the current range and what shows stays meanwhile', () => {
    const refreshed = refresh(modifyFields(shown, { range: () => ALL }))

    expect(refreshed.model.results).toStrictEqual(loaded)
    expect(reading(refreshed.model)).toStrictEqual(Reading.Out())
    expect(refreshed.commands).toMatchObject([
      { name: LoadAnswers.name, args: { range: ALL } },
    ])
  })

  test('refresh after a failure goes back to loading', () => {
    const failed = modifyFields(init(), {
      results: () => Results.Failed({ reason: 'disk full' }),
    })

    expect(refresh(failed).model.results).toStrictEqual(Results.Loading())
  })

  test('the answers of the current range show and the read is settled', () => {
    story(
      update,
      given(modifyFields(init(), { reading: () => Reading.Out() })),
      message(completed()),
      model(current => {
        expect(current.results).toStrictEqual(loaded)
        expect(reading(current)).toStrictEqual(Reading.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('a failed read of the current range says so when nothing shows', () => {
    story(
      update,
      given(modifyFields(init(), { reading: () => Reading.Out() })),
      message(
        Message.FailedLoadAnswers({
          range: DEFAULT_RANGE,
          reason: 'disk full',
        }),
      ),
      model(current => {
        expect(current.results).toStrictEqual(
          Results.Failed({ reason: 'disk full' }),
        )
        expect(reading(current)).toStrictEqual(Reading.Idle())
      }),
    )
  })

  test('a failed read leaves the answers that show', () => {
    story(
      update,
      given(modifyFields(shown, { reading: () => Reading.Out() })),
      message(
        Message.FailedLoadAnswers({
          range: DEFAULT_RANGE,
          reason: 'disk full',
        }),
      ),
      model(current => {
        expect(current.results).toStrictEqual(loaded)
        expect(reading(current)).toStrictEqual(Reading.Idle())
      }),
    )
  })
})

describe('the range', () => {
  test('choosing one shows the loading state and reads it', () => {
    story(
      update,
      given(shown),
      message(Message.SelectedRange({ key: ClassificationRun.rangeKey(ALL) })),
      model(current => {
        expect(current.range).toStrictEqual(ALL)
        expect(current.results).toStrictEqual(Results.Loading())
        expect(reading(current)).toStrictEqual(Reading.Out())
      }),
      Command.expectExact(LoadAnswers({ range: ALL })),
      Command.resolve(LoadAnswers, completed(ALL)),
      model(current => {
        expect(current.results).toStrictEqual(loaded)
      }),
    )
  })

  test('a key that names no range changes nothing', () => {
    story(
      update,
      given(shown),
      message(Message.SelectedRange({ key: 'days:9000' })),
      model(current => {
        expect(current).toStrictEqual(shown)
      }),
      Command.expectNone(),
    )
  })

  test('answers of a range left behind are dropped, and the read of the current one stays out', () => {
    const waiting = modifyFields(init(), {
      range: () => ALL,
      reading: () => Reading.Out(),
    })

    story(
      update,
      given(waiting),
      message(completed(DEFAULT_RANGE)),
      model(current => {
        expect(current).toStrictEqual(waiting)
      }),
      message(
        Message.FailedLoadAnswers({
          range: DEFAULT_RANGE,
          reason: 'disk full',
        }),
      ),
      model(current => {
        expect(current).toStrictEqual(waiting)
      }),
    )
  })
})

describe('new verdicts', () => {
  test('read the answers again in place', () => {
    story(
      update,
      given(shown),
      message(Message.ReceivedVerdicts()),
      model(current => {
        expect(current.results).toStrictEqual(loaded)
        expect(reading(current)).toStrictEqual(Reading.Out())
      }),
      Command.expectExact(LoadAnswers({ range: DEFAULT_RANGE })),
      Command.resolve(LoadAnswers, completed()),
    )
  })

  test('that settle while a read is out read once more after it, however many came', () => {
    story(
      update,
      given(modifyFields(shown, { reading: () => Reading.Out() })),
      message(Message.ReceivedVerdicts()),
      model(current => {
        expect(reading(current)).toStrictEqual(Reading.OutAndBehind())
      }),
      Command.expectNone(),
      message(Message.ReceivedVerdicts()),
      Command.expectNone(),
      message(completed()),
      model(current => {
        expect(reading(current)).toStrictEqual(Reading.Out())
      }),
      Command.expectExact(LoadAnswers({ range: DEFAULT_RANGE })),
      Command.resolve(LoadAnswers, completed()),
      model(current => {
        expect(reading(current)).toStrictEqual(Reading.Idle())
      }),
    )
  })

  test('read once more after a read that failed, too', () => {
    story(
      update,
      given(modifyFields(shown, { reading: () => Reading.OutAndBehind() })),
      message(
        Message.FailedLoadAnswers({
          range: DEFAULT_RANGE,
          reason: 'disk full',
        }),
      ),
      Command.expectExact(LoadAnswers({ range: DEFAULT_RANGE })),
      Command.resolve(LoadAnswers, completed()),
    )
  })
})
