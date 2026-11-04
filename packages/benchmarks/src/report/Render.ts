import type { ModelReport } from './Report'
import type {
  DecisionScore,
  DecisionSuiteScore,
  LanguageScore,
  QuestionScore,
} from './Score'

/**
 * A report as Markdown tables, for a person or an agent reading a terminal.
 *
 * @module
 */

const table = (
  head: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): string =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map(row => `| ${row.join(' | ')} |`),
  ].join('\n')

const millis = (value: number): string =>
  value >= 10_000 ? `${(value / 1000).toFixed(1)} s` : `${value.toFixed(0)} ms`

const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(0)} MB`

const percent = (value: number): string => `${Math.round(value * 100)}%`

const percentOrDash = (value: number | undefined): string =>
  value === undefined ? '-' : percent(value)

const correctCell = (question: QuestionScore): string =>
  question.withinOne === undefined
    ? `${question.correct}/${question.total}`
    : `${question.correct}/${question.total} (±1 ${question.withinOne})`

const statusNote = (report: ModelReport): string => {
  switch (report.status) {
    case 'fresh':
      return 'fresh'
    case 'stale':
      return 'stale'
    case 'unknown':
      return 'unknown'
  }
}

const decisionOf = (report: ModelReport): DecisionScore | undefined =>
  report.score.kind === 'decision' ? report.score : undefined

const languageOf = (report: ModelReport): LanguageScore | undefined =>
  report.score.kind === 'language' ? report.score : undefined

const uniqueStrings = (
  values: ReadonlyArray<string>,
): ReadonlyArray<string> => [...new Set(values)]

// OVERVIEW

const decisionAccuracy = (
  reports: ReadonlyArray<ModelReport>,
  suiteId: string,
): string => {
  const scored = reports.flatMap(report => {
    const suite = decisionOf(report)?.suites.find(item => item.id === suiteId)
    return suite === undefined ? [] : [{ report, suite }]
  })
  const questions = uniqueStrings(
    scored.flatMap(({ suite }) => suite.questions.map(item => item.id)),
  )
  const samples = scored[0]?.suite.samples ?? 0
  return [
    `### ${suiteId}: answers right, of ${samples} samples`,
    table(
      ['Model', ...questions, 'Brier'],
      [
        ...scored.map(({ report, suite }) => [
          report.name,
          ...questions.map(id => {
            const question = suite.questions.find(item => item.id === id)
            return question === undefined ? '-' : correctCell(question)
          }),
          suite.brier.toFixed(3),
        ]),
        [
          '_Most common answer_',
          ...questions.map(id => {
            const question = scored[0]?.suite.questions.find(
              item => item.id === id,
            )
            return question === undefined
              ? '-'
              : `${question.baseline}/${question.total}`
          }),
          '-',
        ],
      ],
    ),
  ].join('\n\n')
}

const decisionSpeed = (reports: ReadonlyArray<ModelReport>): string =>
  [
    '### Speed',
    table(
      [
        'Model',
        'Status',
        'Download',
        'Load',
        'First pass',
        'Pass p50',
        'Pass p95',
        'Drift',
        'Reference max error',
      ],
      reports.flatMap(report => {
        const score = decisionOf(report)
        const suite = score?.suites[0]
        return score === undefined || suite === undefined
          ? []
          : [
              [
                report.name,
                statusNote(report),
                megabytes(score.load.downloadBytes),
                millis(score.load.loadMillis.p50),
                millis(score.load.firstMillis.p50),
                millis(suite.passMillis.p50),
                millis(suite.passMillis.p95),
                suite.drift.toFixed(6),
                score.reference === undefined
                  ? '-'
                  : score.reference.maxError.toFixed(4),
              ],
            ]
      }),
    ),
  ].join('\n\n')

const decisionStateCurve = (reports: ReadonlyArray<ModelReport>): string => {
  const scored = reports.flatMap(report => {
    const suite = decisionOf(report)?.suites[0]
    return suite === undefined ? [] : [{ report, suite }]
  })
  const lines = uniqueStrings(
    scored.flatMap(({ suite }) =>
      suite.stateSweep.map(point => String(point.lines)),
    ),
  )
  return [
    '### Pass time by state length (earlier lines: tokens, p50)',
    table(
      ['Model', ...lines.map(line => `${line} lines`)],
      scored.map(({ report, suite }) => [
        report.name,
        ...lines.map(line => {
          const point = suite.stateSweep.find(
            item => String(item.lines) === line,
          )
          return point === undefined
            ? '-'
            : `${point.stateTokens}${point.truncated ? ' (cut)' : ''}: ${millis(point.millis.p50)}`
        }),
      ]),
    ),
  ].join('\n\n')
}

const languageOverview = (reports: ReadonlyArray<ModelReport>): string => {
  const scored = reports.flatMap(report => {
    const score = languageOf(report)
    const suite = score?.suites[0]
    return score === undefined || suite === undefined
      ? []
      : [{ report, score, suite }]
  })
  const repeats = uniqueStrings(
    scored.flatMap(({ suite }) =>
      suite.speed.map(point => String(point.contextRepeats)),
    ),
  )
  return [
    '### Tasks and speed',
    table(
      [
        'Model',
        'Status',
        'Tasks',
        'Download',
        'Load',
        'First text',
        ...repeats.map(item => `Context ×${item}: tokens, first text, tok/s`),
      ],
      scored.map(({ report, score, suite }) => [
        report.name,
        statusNote(report),
        `${suite.passed}/${suite.total}`,
        megabytes(score.load.downloadBytes),
        millis(score.load.loadMillis.p50),
        millis(score.load.firstMillis.p50),
        ...repeats.map(item => {
          const point = suite.speed.find(
            speed => String(speed.contextRepeats) === item,
          )
          return point === undefined
            ? '-'
            : `${point.inputTokens}, ${millis(point.firstTextMillis.p50)}, ${point.tokensPerSecond.p50.toFixed(1)}`
        }),
      ]),
    ),
  ].join('\n\n')
}

const machineNote = (reports: ReadonlyArray<ModelReport>): string => {
  const machines = uniqueStrings(reports.map(report => report.machine))
  return machines.length <= 1
    ? `Measured on ${machines[0] ?? 'nothing yet'}.`
    : `**Different machines, so the times do not compare:** ${machines.join('; ')}.`
}

const staleNote = (reports: ReadonlyArray<ModelReport>): string => {
  const stale = reports.filter(report => report.status === 'stale')
  return stale.length === 0
    ? ''
    : `**Stale:** ${stale.map(report => report.id).join(', ')}: their inputs changed since they ran. \`bun run bench\` measures them again.`
}

export const overview = (
  reports: ReadonlyArray<ModelReport>,
  missing: ReadonlyArray<string>,
  unreadable: ReadonlyArray<string>,
): string => {
  const decisions = reports.filter(report => decisionOf(report) !== undefined)
  const languages = reports.filter(report => languageOf(report) !== undefined)
  const suiteIds = uniqueStrings(
    decisions.flatMap(
      report => decisionOf(report)?.suites.map(suite => suite.id) ?? [],
    ),
  )
  return [
    ...(decisions.length === 0
      ? []
      : [
          '## Decision models',
          ...suiteIds.map(id => decisionAccuracy(decisions, id)),
          decisionSpeed(decisions),
          decisionStateCurve(decisions),
        ]),
    ...(languages.length === 0
      ? []
      : ['## Language models', languageOverview(languages)]),
    machineNote(reports),
    staleNote(reports),
    missing.length === 0 ? '' : `**Not run yet:** ${missing.join(', ')}.`,
    unreadable.length === 0
      ? ''
      : `**Results this version cannot read, so run them again:** ${unreadable.join(', ')}.`,
  ]
    .filter(section => section !== '')
    .join('\n\n')
}

// ONE MODEL

const questionTable = (suite: DecisionSuiteScore): string =>
  table(
    [
      'Question',
      'Kind',
      'Right',
      'Most common',
      '95% interval',
      '±1',
      'Brier',
      'Conf. right',
      'Conf. wrong',
      'Answers given',
    ],
    suite.questions.map(question => [
      question.id,
      question.kind,
      `${question.correct}/${question.total}`,
      `${question.baseline}/${question.total}`,
      `${percent(question.interval[0])}-${percent(question.interval[1])}`,
      question.withinOne === undefined
        ? '-'
        : `${question.withinOne}/${question.total}`,
      question.brier.toFixed(3),
      percentOrDash(question.confidenceRight),
      percentOrDash(question.confidenceWrong),
      Object.entries(question.answerCounts)
        .map(([label, count]) => `${label} ${count}`)
        .join(', '),
    ]),
  )

const missesTable = (suite: DecisionSuiteScore): string =>
  table(
    ['Question', 'Sample', 'Expected', 'Answered', 'p(answer)', 'p(expected)'],
    suite.questions.flatMap(question =>
      question.answers
        .filter(answer => !answer.correct)
        .map(answer => [
          question.id,
          answer.sample,
          answer.expected,
          answer.actual,
          percent(answer.confidence),
          percent(answer.expectedProbability),
        ]),
    ),
  )

const decisionDetail = (score: DecisionScore): string =>
  score.suites
    .flatMap(suite => [
      `## ${suite.id}`,
      suite.description,
      questionTable(suite),
      `### Misses\n\n${missesTable(suite)}`,
      `### Time\n\nPass with all ${suite.questions.length} questions, ${suite.inputTokens.p50.toFixed(0)} tokens: p50 ${millis(suite.passMillis.p50)}, p95 ${millis(suite.passMillis.p95)}, max ${millis(suite.passMillis.max)}. Answers moved by at most ${suite.drift.toFixed(6)} between rounds.`,
      table(
        ['State lines', 'State tokens', 'p50', 'p95'],
        suite.stateSweep.map(point => [
          String(point.lines),
          `${point.stateTokens}${point.truncated ? ' (cut)' : ''}`,
          millis(point.millis.p50),
          millis(point.millis.p95),
        ]),
      ),
      table(
        ['Questions', 'p50', 'p95'],
        suite.questionSweep.map(point => [
          String(point.questions),
          millis(point.millis.p50),
          millis(point.millis.p95),
        ]),
      ),
    ])
    .concat(
      score.reference === undefined
        ? []
        : [
            `## Against the original checkpoint\n\n${score.reference.cases} cases: mean error ${score.reference.meanError.toFixed(4)}, max ${score.reference.maxError.toFixed(4)}, ${score.reference.flipped} answers flipped.`,
          ],
    )
    .join('\n\n')

const languageDetail = (score: LanguageScore): string =>
  score.suites
    .flatMap(suite => [
      `## ${suite.id}`,
      suite.description,
      table(
        ['Task', 'Passed', 'Tokens', 'Time', 'Answer'],
        suite.tasks.map(task => [
          task.id,
          task.passed ? 'yes' : 'no',
          String(task.outputTokens),
          millis(task.totalMillis),
          task.text.replaceAll('\n', ' ').replaceAll('|', '\\|').slice(0, 120),
        ]),
      ),
      table(
        ['Context', 'Input tokens', 'First text p50', 'tok/s p50'],
        suite.speed.map(point => [
          `×${point.contextRepeats}`,
          String(point.inputTokens),
          millis(point.firstTextMillis.p50),
          point.tokensPerSecond.p50.toFixed(1),
        ]),
      ),
    ])
    .join('\n\n')

export const detail = (report: ModelReport): string =>
  [
    `# ${report.name}`,
    `\`${report.repo}\` at \`${report.revision}\`, runtime \`${report.runtime}\`, ${report.status}. ${report.machine}. Ran ${report.startedAt}, took ${report.wallSeconds.toFixed(0)} s.`,
    `Download ${megabytes(report.score.load.downloadBytes)}. Load p50 ${millis(report.score.load.loadMillis.p50)} and first answer p50 ${millis(report.score.load.firstMillis.p50)}, over ${report.score.load.loadMillis.n} fresh workers.`,
    report.score.kind === 'decision'
      ? decisionDetail(report.score)
      : languageDetail(report.score),
  ].join('\n\n')

// TWO MODELS

const disagreements = (
  left: ModelReport,
  right: ModelReport,
  leftSuite: DecisionSuiteScore,
  rightSuite: DecisionSuiteScore,
): string =>
  table(
    [
      'Question',
      'Sample',
      'Expected',
      `${left.name} answered`,
      `${right.name} answered`,
    ],
    leftSuite.questions.flatMap(question => {
      const other = rightSuite.questions.find(item => item.id === question.id)
      return question.answers.flatMap(answer => {
        const rival = other?.answers.find(item => item.sample === answer.sample)
        return rival === undefined || rival.actual === answer.actual
          ? []
          : [
              [
                question.id,
                answer.sample,
                answer.expected,
                `${answer.actual}${answer.correct ? ' ✓' : ''} (${percent(answer.confidence)})`,
                `${rival.actual}${rival.correct ? ' ✓' : ''} (${percent(rival.confidence)})`,
              ],
            ]
      })
    }),
  )

export const comparison = (left: ModelReport, right: ModelReport): string => {
  const leftScore = decisionOf(left)
  const rightScore = decisionOf(right)
  const pairs =
    leftScore === undefined || rightScore === undefined
      ? []
      : leftScore.suites.flatMap(suite => {
          const other = rightScore.suites.find(item => item.id === suite.id)
          return other === undefined ? [] : [{ suite, other }]
        })
  return [
    overview([left, right], [], []),
    ...pairs.flatMap(({ suite, other }) => [
      `### ${suite.id}: where they answer differently`,
      disagreements(left, right, suite, other),
    ]),
  ].join('\n\n')
}
