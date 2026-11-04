import { Option } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import * as ClassificationRun from '../../../domain/classificationRun'
import { type Classifier, Kind } from '../../../domain/classifier'
import {
  Count,
  CountEligible,
  Distribution,
  FinishRun,
  LoadDistribution,
  LoadRun,
  Message,
  type Model,
  StartRun,
  StopRun,
  init,
  receiveClassifier,
  update,
} from './history'

const NOW = 1_700_000_000

const option = (label: string) => ({
  label,
  maybeDescription: Option.none<string>(),
})

const area: Classifier = {
  id: 'area',
  name: 'Área',
  question: 'Which part of the business is message for?',
  kind: Kind.Choice({ options: [option('ventas'), option('soporte')] }),
  isEnabled: true,
  showsInChat: true,
  version: 2,
  updatedAt: NOW,
}

const { DEFAULT_RANGE } = ClassificationRun

const ALL = ClassificationRun.Range.All()

const makeRun = (total = 128): ClassificationRun.Run =>
  ClassificationRun.start({
    id: 'run-1',
    classifierId: area.id,
    range: DEFAULT_RANGE,
    nowSeconds: NOW,
    total,
  })

const counting = (): Model => init(area).model

const counted = (count: number): Model =>
  modifyFields(counting(), { count: () => Count.Counted({ count }) })

const withRun = (
  current: Model,
  run: ClassificationRun.Run,
  remaining: number,
): Model =>
  modifyFields(current, {
    maybeRun: () => Option.some(run),
    remaining: () => remaining,
  })

const running = (total = 128, remaining = total): Model =>
  withRun(counted(5), makeRun(total), remaining)

const over = (run: ClassificationRun.Run): Model =>
  modifyFields(withRun(counted(5), run, 0), {
    distribution: () => Distribution.Loaded({ buckets: [] }),
  })

const finished = ClassificationRun.finish(makeRun(), NOW + 600)

const stopped = ClassificationRun.stop(makeRun(), NOW + 120)

const buckets: ReadonlyArray<ClassificationRun.Bucket> = [
  { label: 'ventas', count: 40 },
  { label: 'soporte', count: 8 },
]

describe('init', () => {
  test('counts the default range and reads the latest run', () => {
    const initial = init(area)

    expect(initial.model.classifier).toEqual(area)
    expect(initial.model.range).toEqual(DEFAULT_RANGE)
    expect(initial.model.count).toEqual(Count.Counting())
    expect(initial.model.maybeRun).toEqual(Option.none())
    expect(initial.model.isStarting).toBe(false)
    expect(initial.model.isStopping).toBe(false)
    expect(initial.model.distribution).toEqual(Distribution.Idle())
    expect(initial.model.maybeNotice).toEqual(Option.none())
    expect(initial.commands?.map(({ name }) => name)).toEqual([
      LoadRun.name,
      CountEligible.name,
    ])
    expect(initial.commands?.map(({ args }) => args)).toEqual([
      { classifierId: area.id },
      { classifier: area, range: DEFAULT_RANGE },
    ])
  })
})

describe('the range', () => {
  test('a known key sets the range and counts it again', () => {
    story(
      update,
      given(counted(5)),
      message(Message.SelectedRange({ key: 'all' })),
      model(current => {
        expect(current.range).toEqual(ALL)
        expect(current.count).toEqual(Count.Counting())
      }),
      Command.expectExact(CountEligible({ classifier: area, range: ALL })),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: ALL, count: 900 }),
      ),
      model(current => {
        expect(current.count).toEqual(Count.Counted({ count: 900 }))
      }),
    )
  })

  test('an unknown key changes nothing', () => {
    story(
      update,
      given(counted(5)),
      message(Message.SelectedRange({ key: 'days:365' })),
      model(current => {
        expect(current.range).toEqual(DEFAULT_RANGE)
        expect(current.count).toEqual(Count.Counted({ count: 5 }))
      }),
      Command.expectNone(),
    )
  })

  test('a count for another range than the current one is ignored', () => {
    story(
      update,
      given(counting()),
      message(Message.CompletedCountEligible({ range: ALL, count: 900 })),
      model(current => {
        expect(current.count).toEqual(Count.Counting())
      }),
      message(
        Message.FailedCountEligible({
          range: ALL,
          reason: 'The disk is full.',
        }),
      ),
      model(current => {
        expect(current.count).toEqual(Count.Counting())
      }),
      Command.expectNone(),
    )
  })

  test('a failed count for the current range is kept', () => {
    story(
      update,
      given(counting()),
      message(
        Message.FailedCountEligible({
          range: DEFAULT_RANGE,
          reason: 'The disk is full.',
        }),
      ),
      model(current => {
        expect(current.count).toEqual(
          Count.Failed({ reason: 'The disk is full.' }),
        )
      }),
    )
  })

  test('a count for the current range is kept', () => {
    story(
      update,
      given(counting()),
      message(
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 128 }),
      ),
      model(current => {
        expect(current.count).toEqual(Count.Counted({ count: 128 }))
      }),
    )
  })
})

describe('starting a run', () => {
  test('is ignored while the messages are being counted', () => {
    story(
      update,
      given(counting()),
      message(Message.ClickedRun()),
      model(current => {
        expect(current.isStarting).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('is ignored when there is nothing to score', () => {
    story(
      update,
      given(counted(0)),
      message(Message.ClickedRun()),
      model(current => {
        expect(current.isStarting).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('is ignored after a failed count', () => {
    story(
      update,
      given(
        modifyFields(counting(), {
          count: () => Count.Failed({ reason: 'x' }),
        }),
      ),
      message(Message.ClickedRun()),
      Command.expectNone(),
    )
  })

  test('is ignored while a run is running', () => {
    story(
      update,
      given(running()),
      message(Message.ClickedRun()),
      model(current => {
        expect(current.isStarting).toBe(false)
      }),
      Command.expectNone(),
    )
  })

  test('is ignored while another start is in flight', () => {
    story(
      update,
      given(modifyFields(counted(5), { isStarting: () => true })),
      message(Message.ClickedRun()),
      Command.expectNone(),
    )
  })

  test('queues the range and then follows the run', () => {
    const run = makeRun(5)

    story(
      update,
      given(counted(5)),
      message(Message.ClickedRun()),
      model(current => {
        expect(current.isStarting).toBe(true)
      }),
      Command.expectExact(StartRun({ classifier: area, range: DEFAULT_RANGE })),
      Command.resolve(StartRun, Message.CompletedStartRun({ run })),
      model(current => {
        expect(current.isStarting).toBe(false)
        expect(current.maybeRun).toEqual(Option.some(run))
        expect(current.remaining).toBe(5)
        expect(current.distribution).toEqual(Distribution.Idle())
      }),
    )
  })

  test('a start that fails says so and can be tried again', () => {
    story(
      update,
      given(counted(5)),
      message(Message.ClickedRun()),
      Command.resolve(
        StartRun,
        Message.FailedStartRun({ reason: 'The database is not open yet.' }),
      ),
      model(current => {
        expect(current.isStarting).toBe(false)
        expect(current.maybeRun).toEqual(Option.none())
        expect(current.maybeNotice).toEqual(
          Option.some('The database is not open yet.'),
        )
      }),
      message(Message.ClickedRun()),
      Command.expectExact(StartRun({ classifier: area, range: DEFAULT_RANGE })),
      Command.resolve(StartRun, Message.CompletedStartRun({ run: makeRun(5) })),
    )
  })

  test('clears the distribution of the run before', () => {
    story(
      update,
      given(over(finished)),
      message(Message.ClickedRun()),
      Command.resolve(StartRun, Message.CompletedStartRun({ run: makeRun(9) })),
      model(current => {
        expect(current.distribution).toEqual(Distribution.Idle())
        expect(current.remaining).toBe(9)
      }),
    )
  })
})

describe('the progress of a run', () => {
  test('a poll for the current run updates what is left', () => {
    story(
      update,
      given(running(128, 128)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 86 })),
      model(current => {
        expect(current.remaining).toBe(86)
      }),
      Command.expectNone(),
    )
  })

  test('a poll for another run is ignored', () => {
    story(
      update,
      given(running(128, 128)),
      message(Message.ChangedRemaining({ runId: 'run-0', remaining: 0 })),
      model(current => {
        expect(current.remaining).toBe(128)
      }),
      Command.expectNone(),
    )
  })

  test('a poll after the run is over is ignored', () => {
    story(
      update,
      given(over(finished)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 3 })),
      model(current => {
        expect(current.remaining).toBe(0)
      }),
      Command.expectNone(),
    )
  })

  test('nothing left finishes the run, and then reads the answers and counts again', () => {
    story(
      update,
      given(running(128, 4)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      model(current => {
        expect(current.remaining).toBe(0)
      }),
      Command.expectExact(FinishRun({ run: makeRun() })),
      Command.resolve(FinishRun, Message.CompletedFinishRun({ run: finished })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.some(finished))
        expect(current.distribution).toEqual(Distribution.Loading())
        expect(current.count).toEqual(Count.Counting())
      }),
      Command.expectExact(
        LoadDistribution({ classifier: area, since: finished.since }),
        CountEligible({ classifier: area, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        LoadDistribution,
        Message.CompletedLoadDistribution({ buckets }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 0 }),
      ),
      model(current => {
        expect(current.distribution).toEqual(Distribution.Loaded({ buckets }))
        expect(current.count).toEqual(Count.Counted({ count: 0 }))
      }),
    )
  })

  test('a run of nothing finishes at its first poll', () => {
    story(
      update,
      given(running(0, 0)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      Command.expectExact(FinishRun({ run: makeRun(0) })),
      Command.resolve(
        FinishRun,
        Message.CompletedFinishRun({
          run: ClassificationRun.finish(makeRun(0), NOW + 1),
        }),
      ),
      Command.resolve(
        LoadDistribution,
        Message.CompletedLoadDistribution({ buckets: [] }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 0 }),
      ),
    )
  })

  test('a run that cannot be finished says so and stays running', () => {
    story(
      update,
      given(running(128, 4)),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      Command.resolve(
        FinishRun,
        Message.FailedFinishRun({ reason: 'The disk is full.' }),
      ),
      model(current => {
        expect(current.maybeNotice).toEqual(Option.some('The disk is full.'))
        expect(
          Option.exists(current.maybeRun, ClassificationRun.isRunning),
        ).toBe(true)
      }),
    )
  })
})

describe('stopping a run', () => {
  test('marks the run stopped, then reads the answers and counts again', () => {
    story(
      update,
      given(running(128, 60)),
      message(Message.ClickedStop()),
      model(current => {
        expect(current.isStopping).toBe(true)
      }),
      Command.expectExact(StopRun({ run: makeRun() })),
      Command.resolve(StopRun, Message.CompletedStopRun({ run: stopped })),
      model(current => {
        expect(current.isStopping).toBe(false)
        expect(current.maybeRun).toEqual(Option.some(stopped))
        expect(current.distribution).toEqual(Distribution.Loading())
        expect(current.count).toEqual(Count.Counting())
      }),
      Command.expectExact(
        LoadDistribution({ classifier: area, since: stopped.since }),
        CountEligible({ classifier: area, range: DEFAULT_RANGE }),
      ),
      Command.resolve(
        LoadDistribution,
        Message.CompletedLoadDistribution({ buckets }),
      ),
      Command.resolve(
        CountEligible,
        Message.CompletedCountEligible({ range: DEFAULT_RANGE, count: 60 }),
      ),
    )
  })

  test('is ignored without a running run', () => {
    story(
      update,
      given(counted(5)),
      message(Message.ClickedStop()),
      Command.expectNone(),
    )
    story(
      update,
      given(over(finished)),
      message(Message.ClickedStop()),
      Command.expectNone(),
    )
  })

  test('is ignored while a stop is in flight', () => {
    story(
      update,
      given(modifyFields(running(), { isStopping: () => true })),
      message(Message.ClickedStop()),
      Command.expectNone(),
    )
  })

  test('does not finish the run while it is being stopped', () => {
    story(
      update,
      given(modifyFields(running(128, 60), { isStopping: () => true })),
      message(Message.ChangedRemaining({ runId: 'run-1', remaining: 0 })),
      model(current => {
        expect(current.remaining).toBe(0)
      }),
      Command.expectNone(),
    )
  })

  test('a stop that fails says so and leaves the run running', () => {
    story(
      update,
      given(running()),
      message(Message.ClickedStop()),
      Command.resolve(
        StopRun,
        Message.FailedStopRun({ reason: 'The disk is full.' }),
      ),
      model(current => {
        expect(current.isStopping).toBe(false)
        expect(current.maybeNotice).toEqual(Option.some('The disk is full.'))
        expect(
          Option.exists(current.maybeRun, ClassificationRun.isRunning),
        ).toBe(true)
      }),
    )
  })
})

describe('the latest run', () => {
  test('a finished run reads its answers', () => {
    story(
      update,
      given(counting()),
      message(Message.CompletedLoadRun({ maybeRun: Option.some(finished) })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.some(finished))
        expect(current.distribution).toEqual(Distribution.Loading())
      }),
      Command.expectExact(
        LoadDistribution({ classifier: area, since: finished.since }),
      ),
      Command.resolve(
        LoadDistribution,
        Message.CompletedLoadDistribution({ buckets }),
      ),
      model(current => {
        expect(current.distribution).toEqual(Distribution.Loaded({ buckets }))
      }),
    )
  })

  test('a stopped run reads its answers', () => {
    story(
      update,
      given(counting()),
      message(Message.CompletedLoadRun({ maybeRun: Option.some(stopped) })),
      Command.expectExact(
        LoadDistribution({ classifier: area, since: stopped.since }),
      ),
      Command.resolve(
        LoadDistribution,
        Message.CompletedLoadDistribution({ buckets }),
      ),
    )
  })

  test('a running run waits for the poll and reads nothing', () => {
    const run = makeRun(128)

    story(
      update,
      given(counting()),
      message(Message.CompletedLoadRun({ maybeRun: Option.some(run) })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.some(run))
        expect(current.remaining).toBe(128)
        expect(current.distribution).toEqual(Distribution.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('no run reads nothing', () => {
    story(
      update,
      given(counting()),
      message(Message.CompletedLoadRun({ maybeRun: Option.none() })),
      model(current => {
        expect(current.maybeRun).toEqual(Option.none())
        expect(current.distribution).toEqual(Distribution.Idle())
      }),
      Command.expectNone(),
    )
  })

  test('a run that cannot be read is a notice', () => {
    story(
      update,
      given(counting()),
      message(
        Message.FailedLoadRun({ reason: 'The database is not open yet.' }),
      ),
      model(current => {
        expect(current.maybeNotice).toEqual(
          Option.some('The database is not open yet.'),
        )
      }),
    )
  })

  test('answers that cannot be read are kept as a failure', () => {
    story(
      update,
      given(over(finished)),
      message(Message.FailedLoadDistribution({ reason: 'The disk is full.' })),
      model(current => {
        expect(current.distribution).toEqual(
          Distribution.Failed({ reason: 'The disk is full.' }),
        )
      }),
    )
  })
})

describe('the notice', () => {
  test('is dismissed', () => {
    story(
      update,
      given(modifyFields(counting(), { maybeNotice: () => Option.some('x') })),
      message(Message.ClickedDismissNotice()),
      model(current => {
        expect(current.maybeNotice).toEqual(Option.none())
      }),
    )
  })
})

describe('receiveClassifier', () => {
  test('replaces the classifier and keeps the rest', () => {
    const switchedOff: Classifier = modifyFields(area, {
      isEnabled: () => false,
      version: () => 3,
    })
    const current = running(128, 60)
    const received = receiveClassifier(current, switchedOff)

    expect(received.classifier).toEqual(switchedOff)
    expect(received.maybeRun).toEqual(current.maybeRun)
    expect(received.remaining).toBe(60)
    expect(received.range).toEqual(current.range)
    expect(received.count).toEqual(current.count)
  })
})
