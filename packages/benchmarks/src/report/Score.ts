import { Reasoning, ToolCalls } from '@robotina/ai-transformers'

import type {
  ColdRun,
  DecisionMeasurements,
  DecisionPass,
  DecisionSuiteRun,
  LanguageMeasurements,
  LanguageSuiteRun,
} from '../domain/Result'
import { optionLabels } from '../domain/Suite'
import type { Check, Question } from '../domain/Suite'
import { argmax, brier, maxDifference, summarize, wilson } from './Stats'
import type { Summary } from './Stats'

/**
 * What the stored measurements mean, computed when a report is read. Nothing
 * here runs on a GPU or is part of a run's Turbo hash, so a new metric or a
 * fixed formula applies to every stored result at once.
 *
 * @module
 */

// LOAD

export type LoadScore = Readonly<{
  downloadBytes: number
  loadMillis: Summary
  firstMillis: Summary
}>

export const scoreLoad = (
  downloadBytes: number,
  cold: ReadonlyArray<ColdRun>,
): LoadScore => ({
  downloadBytes,
  loadMillis: summarize(cold.map(run => run.loadMillis)),
  firstMillis: summarize(cold.map(run => run.firstMillis)),
})

// DECISION

export type Answer = Readonly<{
  sample: string
  expected: string
  actual: string
  /** The probability the model gave its answer. */
  confidence: number
  /** The probability the model gave the right answer. */
  expectedProbability: number
  correct: boolean
  /** Levels between the answer and the right one, for a scale. */
  distance: number
}>

export type QuestionScore = Readonly<{
  id: string
  kind: Question['kind']
  /** Samples this question applies to. */
  total: number
  correct: number
  /** What always giving the most common right answer would score: below it, the model adds nothing. */
  baseline: number
  accuracy: number
  /** The 95% interval of `accuracy`. */
  interval: readonly [number, number]
  /** Answers at most one level off, for a scale. */
  withinOne: number | undefined
  /** Mean multi-class Brier score; lower is better, 0 is perfect. */
  brier: number
  /** Mean probability given to the answer when it was right, then when it was wrong. */
  confidenceRight: number | undefined
  confidenceWrong: number | undefined
  /** How many times each option was the answer, over every sample. */
  answerCounts: Readonly<Record<string, number>>
  answers: ReadonlyArray<Answer>
}>

export type DecisionSuiteScore = Readonly<{
  id: string
  description: string
  samples: number
  questions: ReadonlyArray<QuestionScore>
  /** Mean Brier over the questions. */
  brier: number
  /** Time per pass with all the suite's questions, over the samples and rounds. */
  passMillis: Summary
  inputTokens: Summary
  /** The largest change in any probability between rounds; 0 means answers repeat exactly. */
  drift: number
  stateSweep: ReadonlyArray<
    Readonly<{
      lines: number
      stateTokens: number
      truncated: boolean
      millis: Summary
    }>
  >
  questionSweep: ReadonlyArray<Readonly<{ questions: number; millis: Summary }>>
}>

const mean = (values: ReadonlyArray<number>): number | undefined =>
  values.length === 0
    ? undefined
    : values.reduce((sum, value) => sum + value, 0) / values.length

const toAnswer = (
  labels: ReadonlyArray<string>,
  pass: DecisionPass,
  question: string,
  expected: string,
): Answer | undefined => {
  const probabilities = pass.probabilities[question]
  const expectedIndex = labels.indexOf(expected)
  if (probabilities === undefined || expectedIndex < 0) return undefined
  const actualIndex = argmax(probabilities)
  return {
    sample: pass.sample,
    expected,
    actual: labels[actualIndex] ?? '?',
    confidence: probabilities[actualIndex] ?? 0,
    expectedProbability: probabilities[expectedIndex] ?? 0,
    correct: actualIndex === expectedIndex,
    distance: Math.abs(actualIndex - expectedIndex),
  }
}

/** How many samples share the most common right answer of a question. */
const baselineOf = (answers: ReadonlyArray<Answer>): number => {
  const counts = new Map<string, number>()
  for (const { expected } of answers) {
    counts.set(expected, (counts.get(expected) ?? 0) + 1)
  }
  return Math.max(0, ...counts.values())
}

const scoreQuestion = (
  run: DecisionSuiteRun,
  id: string,
  question: Question,
): QuestionScore => {
  const labels = optionLabels(question)
  const passes = run.rounds[0] ?? []
  const passBySample = new Map(passes.map(pass => [pass.sample, pass]))
  const answers = run.suite.samples.flatMap(sample => {
    const expected = sample.labels[id]
    const pass = passBySample.get(sample.id)
    if (expected === undefined || pass === undefined) return []
    const answer = toAnswer(labels, pass, id, expected)
    return answer === undefined ? [] : [answer]
  })
  const correct = answers.filter(answer => answer.correct).length
  const counts = Object.fromEntries(labels.map(label => [label, 0]))
  for (const pass of passes) {
    const probabilities = pass.probabilities[id]
    const label =
      probabilities === undefined ? undefined : labels[argmax(probabilities)]
    if (label !== undefined) counts[label] = (counts[label] ?? 0) + 1
  }
  const scores = answers.flatMap(answer => {
    const probabilities = passBySample.get(answer.sample)?.probabilities[id]
    return probabilities === undefined
      ? []
      : [brier(probabilities, labels.indexOf(answer.expected))]
  })
  return {
    id,
    kind: question.kind,
    total: answers.length,
    correct,
    baseline: baselineOf(answers),
    accuracy: answers.length === 0 ? 0 : correct / answers.length,
    interval: wilson(correct, answers.length),
    withinOne:
      question.kind === 'rate'
        ? answers.filter(answer => answer.distance <= 1).length
        : undefined,
    brier: mean(scores) ?? 0,
    confidenceRight: mean(
      answers.filter(answer => answer.correct).map(answer => answer.confidence),
    ),
    confidenceWrong: mean(
      answers
        .filter(answer => !answer.correct)
        .map(answer => answer.confidence),
    ),
    answerCounts: counts,
    answers,
  }
}

const driftOf = (run: DecisionSuiteRun): number => {
  const [first = [], ...others] = run.rounds
  const firstBySample = new Map(first.map(pass => [pass.sample, pass]))
  return others.flat().reduce((max, pass) => {
    const baseline = firstBySample.get(pass.sample)
    return Object.entries(pass.probabilities).reduce(
      (largest, [question, probabilities]) =>
        Math.max(
          largest,
          maxDifference(probabilities, baseline?.probabilities[question] ?? []),
        ),
      max,
    )
  }, 0)
}

export const scoreDecisionSuite = (
  run: DecisionSuiteRun,
): DecisionSuiteScore => {
  const questions = Object.entries(run.suite.questions).map(([id, question]) =>
    scoreQuestion(run, id, question),
  )
  const passes = run.rounds.flat()
  return {
    id: run.suite.id,
    description: run.suite.description,
    samples: run.suite.samples.length,
    questions,
    brier: mean(questions.map(question => question.brier)) ?? 0,
    passMillis: summarize(passes.map(pass => pass.millis)),
    inputTokens: summarize(passes.map(pass => pass.inputTokens)),
    drift: driftOf(run),
    stateSweep: run.stateSweep.map(point => ({
      lines: point.lines,
      stateTokens: point.stateTokens,
      truncated: point.stateTruncated,
      millis: summarize(point.millis),
    })),
    questionSweep: run.questionSweep.map(point => ({
      questions: point.questions,
      millis: summarize(point.millis),
    })),
  }
}

export type ReferenceScore = Readonly<{
  cases: number
  /** The largest distance from the original checkpoint in any probability. */
  maxError: number
  /** The mean distance over every probability. */
  meanError: number
  /** Cases whose most likely option differs from the original's. */
  flipped: number
}>

export const scoreReference = (
  measurements: DecisionMeasurements,
): ReferenceScore | undefined => {
  const { reference } = measurements
  if (reference.length === 0) return undefined
  const errors = reference.flatMap(run =>
    run.expected.map((value, index) =>
      Math.abs(value - (run.actual[index] ?? Number.NaN)),
    ),
  )
  return {
    cases: reference.length,
    maxError: Math.max(...errors),
    meanError: mean(errors) ?? 0,
    flipped: reference.filter(
      run => argmax(run.expected) !== argmax(run.actual),
    ).length,
  }
}

export type DecisionScore = Readonly<{
  kind: 'decision'
  load: LoadScore
  suites: ReadonlyArray<DecisionSuiteScore>
  reference: ReferenceScore | undefined
}>

export const scoreDecision = (
  measurements: DecisionMeasurements,
): DecisionScore => ({
  kind: 'decision',
  load: scoreLoad(measurements.downloadBytes, measurements.cold),
  suites: measurements.suites.map(scoreDecisionSuite),
  reference: scoreReference(measurements),
})

// LANGUAGE

/** The answer without its reasoning, which a check must not read. */
const answerText = (text: string): string =>
  Reasoning.split(text)
    .filter(segment => segment._tag === 'Text')
    .map(segment => segment.text)
    .join('')

/** The first JSON object in a text, fences and prose around it ignored. */
const firstJsonObject = (text: string): unknown => {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end < start) return undefined
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
}

/** Whether a generated text passes a task's check. */
export const passes = (check: Check, text: string): boolean => {
  const answer = answerText(text)
  switch (check.kind) {
    case 'contains': {
      const lower = answer.toLowerCase()
      const holds = (needle: string) => lower.includes(needle.toLowerCase())
      return check.anyOf.some(holds) && !(check.noneOf ?? []).some(holds)
    }
    case 'json': {
      const value = firstJsonObject(answer)
      if (typeof value !== 'object' || value === null) return false
      const keysHold = (check.keys ?? []).every(key =>
        Object.hasOwn(value, key),
      )
      const valuesHold = Object.entries(check.equals ?? {}).every(
        ([key, expected]) =>
          JSON.stringify(Reflect.get(value, key)) === JSON.stringify(expected),
      )
      return keysHold && valuesHold
    }
    case 'tool':
      return ToolCalls.parse(answer).toolCalls.some(
        call => call.name === check.name,
      )
  }
}

export type TaskScore = Readonly<{
  id: string
  passed: boolean
  text: string
  outputTokens: number
  totalMillis: number
}>

export type SpeedScore = Readonly<{
  contextRepeats: number
  inputTokens: number
  firstTextMillis: Summary
  /** Output tokens per second after the first text came back. */
  tokensPerSecond: Summary
}>

export type LanguageSuiteScore = Readonly<{
  id: string
  description: string
  passed: number
  total: number
  tasks: ReadonlyArray<TaskScore>
  speed: ReadonlyArray<SpeedScore>
}>

const tokensPerSecond = (
  outputTokens: number,
  firstTextMillis: number,
  totalMillis: number,
): number =>
  totalMillis > firstTextMillis
    ? (Math.max(0, outputTokens - 1) * 1000) / (totalMillis - firstTextMillis)
    : 0

export const scoreLanguageSuite = (
  run: LanguageSuiteRun,
): LanguageSuiteScore => {
  const generationByTask = new Map(
    run.tasks.map(task => [task.task, task.generation]),
  )
  const tasks = run.suite.tasks.flatMap(task => {
    const generation = generationByTask.get(task.id)
    return generation === undefined
      ? []
      : [
          {
            id: task.id,
            passed: passes(task.check, generation.text),
            text: generation.text,
            outputTokens: generation.outputTokens,
            totalMillis: generation.totalMillis,
          },
        ]
  })
  return {
    id: run.suite.id,
    description: run.suite.description,
    passed: tasks.filter(task => task.passed).length,
    total: tasks.length,
    tasks,
    speed: run.speed.map(point => ({
      contextRepeats: point.contextRepeats,
      inputTokens: point.generations[0]?.inputTokens ?? 0,
      firstTextMillis: summarize(
        point.generations.map(generation => generation.firstTextMillis),
      ),
      tokensPerSecond: summarize(
        point.generations.map(generation =>
          tokensPerSecond(
            generation.outputTokens,
            generation.firstTextMillis,
            generation.totalMillis,
          ),
        ),
      ),
    })),
  }
}

export type LanguageScore = Readonly<{
  kind: 'language'
  load: LoadScore
  suites: ReadonlyArray<LanguageSuiteScore>
}>

export const scoreLanguage = (
  measurements: LanguageMeasurements,
): LanguageScore => ({
  kind: 'language',
  load: scoreLoad(measurements.downloadBytes, measurements.cold),
  suites: measurements.suites.map(scoreLanguageSuite),
})
