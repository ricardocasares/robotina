import { Array, Match, Option, Schema, String } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  type ChoiceOption,
  type Classifier,
  type ClassifierId,
  Kind,
  KindTag,
  MAX_LEVELS,
  MIN_OPTIONS,
  isCatchAllLabel,
  isSameDefinition,
} from './classifier'
import * as ClassifierColor from './classifierColor'

/**
 * What the editor holds while a classifier is being written: every field of
 * every kind at once, so switching the kind of answer keeps what was typed
 * for the others until the draft is saved. `toClassifier` turns the draft
 * into the `Classifier` the store keeps, trimming the text and bumping the
 * version when the question or the kind changed; `issues` says what still
 * stops a save and `warnings` what the person should know but may keep.
 */

/** The two kinds that list options: a choice's options and a scale's levels. */
export const ListKind = Schema.Literals(['Choice', 'Score'])
export type ListKind = typeof ListKind.Type

export const OptionDraft = Schema.Struct({
  label: Schema.String,
  description: Schema.String,
})
export type OptionDraft = typeof OptionDraft.Type

export const Draft = Schema.Struct({
  name: Schema.String,
  question: Schema.String,
  /** The kind of answer being edited; the lists and texts of the other kinds are kept. */
  kind: KindTag,
  /** A choice's options. */
  options: Schema.Array(OptionDraft),
  /** A scale's levels, lowest first. */
  levels: Schema.Array(OptionDraft),
  /** What a yes looks like. */
  yes: Schema.String,
  /** What a no looks like. */
  no: Schema.String,
  isEnabled: Schema.Boolean,
  showsInChat: Schema.Boolean,
})
export type Draft = typeof Draft.Type

export const Direction = Schema.Literals(['Up', 'Down'])
export type Direction = typeof Direction.Type

const emptyOption = (): OptionDraft => ({ label: '', description: '' })

/** The spike's advice: three levels score better than five. */
const DEFAULT_LEVELS = 3

/** A choice with two empty options, three empty levels and nothing described, enabled and shown in chat. */
export const empty = (): Draft => ({
  name: '',
  question: '',
  kind: 'Choice',
  options: Array.makeBy(MIN_OPTIONS, emptyOption),
  levels: Array.makeBy(DEFAULT_LEVELS, emptyOption),
  yes: '',
  no: '',
  isEnabled: true,
  showsInChat: true,
})

const toOptionDraft = (option: ChoiceOption): OptionDraft => ({
  label: option.label,
  description: Option.getOrElse(option.maybeDescription, () => ''),
})

/** The draft of a stored classifier: its kind's list filled in, the other kinds as `empty` has them. */
export const fromClassifier = (classifier: Classifier): Draft => {
  const base = modifyFields(empty(), {
    name: () => classifier.name,
    question: () => classifier.question,
    kind: () => classifier.kind._tag,
    isEnabled: () => classifier.isEnabled,
    showsInChat: () => classifier.showsInChat,
  })

  return Kind.match<Draft>(classifier.kind, {
    Choice: ({ options }) =>
      modifyFields(base, { options: () => Array.map(options, toOptionDraft) }),
    Score: ({ levels }) =>
      modifyFields(base, { levels: () => Array.map(levels, toOptionDraft) }),
    YesNo: ({ maybeYes, maybeNo }) =>
      modifyFields(base, {
        yes: () => Option.getOrElse(maybeYes, () => ''),
        no: () => Option.getOrElse(maybeNo, () => ''),
      }),
  })
}

// LISTS

export const listOf = (
  draft: Draft,
  kind: ListKind,
): ReadonlyArray<OptionDraft> =>
  Match.value(kind).pipe(
    Match.when('Choice', () => draft.options),
    Match.when('Score', () => draft.levels),
    Match.exhaustive,
  )

const withList = (
  draft: Draft,
  kind: ListKind,
  change: (list: ReadonlyArray<OptionDraft>) => ReadonlyArray<OptionDraft>,
): Draft =>
  Match.value(kind).pipe(
    Match.when('Choice', () => modifyFields(draft, { options: change })),
    Match.when('Score', () => modifyFields(draft, { levels: change })),
    Match.exhaustive,
  )

/** The list kind a draft's selected kind edits, if any. */
export const maybeListKind = (draft: Draft): Option.Option<ListKind> =>
  Match.value(draft.kind).pipe(
    Match.withReturnType<Option.Option<ListKind>>(),
    Match.when('Choice', () => Option.some('Choice' as const)),
    Match.when('Score', () => Option.some('Score' as const)),
    Match.when('YesNo', () => Option.none()),
    Match.exhaustive,
  )

/** A scale stops at `MAX_LEVELS`; a choice has no limit. */
export const canAddOption = (draft: Draft, kind: ListKind): boolean =>
  Match.value(kind).pipe(
    Match.when('Choice', () => true),
    Match.when('Score', () => draft.levels.length < MAX_LEVELS),
    Match.exhaustive,
  )

/** A list never goes below the minimum. */
export const canRemoveOption = (draft: Draft, kind: ListKind): boolean =>
  listOf(draft, kind).length > MIN_OPTIONS

// EDITS

export const setName = (draft: Draft, name: string): Draft =>
  modifyFields(draft, { name: () => name })

export const setQuestion = (draft: Draft, question: string): Draft =>
  modifyFields(draft, { question: () => question })

export const selectKind = (draft: Draft, kind: KindTag): Draft =>
  modifyFields(draft, { kind: () => kind })

const modifyAt = (
  list: ReadonlyArray<OptionDraft>,
  index: number,
  change: (option: OptionDraft) => OptionDraft,
): ReadonlyArray<OptionDraft> =>
  Array.map(list, (option, position) =>
    position === index ? change(option) : option,
  )

export const setLabel = (
  draft: Draft,
  kind: ListKind,
  index: number,
  label: string,
): Draft =>
  withList(draft, kind, list =>
    modifyAt(list, index, option =>
      modifyFields(option, { label: () => label }),
    ),
  )

export const setDescription = (
  draft: Draft,
  kind: ListKind,
  index: number,
  description: string,
): Draft =>
  withList(draft, kind, list =>
    modifyAt(list, index, option =>
      modifyFields(option, { description: () => description }),
    ),
  )

export const addOption = (draft: Draft, kind: ListKind): Draft =>
  canAddOption(draft, kind)
    ? withList(draft, kind, list => Array.append(list, emptyOption()))
    : draft

export const removeOption = (
  draft: Draft,
  kind: ListKind,
  index: number,
): Draft =>
  canRemoveOption(draft, kind)
    ? withList(draft, kind, list => Array.remove(list, index))
    : draft

const swap = (
  list: ReadonlyArray<OptionDraft>,
  from: number,
  to: number,
): ReadonlyArray<OptionDraft> =>
  Option.match(Option.all([Array.get(list, from), Array.get(list, to)]), {
    onNone: () => list,
    onSome: ([a, b]) =>
      Array.map(list, (option, position) =>
        position === from ? b : position === to ? a : option,
      ),
  })

/** Moves an option one place up or down; an edge is left where it is. */
export const moveOption = (
  draft: Draft,
  kind: ListKind,
  index: number,
  direction: Direction,
): Draft =>
  withList(draft, kind, list =>
    Match.value(direction).pipe(
      Match.when('Up', () => swap(list, index, index - 1)),
      Match.when('Down', () => swap(list, index, index + 1)),
      Match.exhaustive,
    ),
  )

export const setYes = (draft: Draft, yes: string): Draft =>
  modifyFields(draft, { yes: () => yes })

export const setNo = (draft: Draft, no: string): Draft =>
  modifyFields(draft, { no: () => no })

export const setEnabled = (draft: Draft, isEnabled: boolean): Draft =>
  modifyFields(draft, { isEnabled: () => isEnabled })

export const setShowsInChat = (draft: Draft, showsInChat: boolean): Draft =>
  modifyFields(draft, { showsInChat: () => showsInChat })

// VALIDATION

/** What stops a draft from being saved. */
export const Issue = defineTaggedUnion({
  MissingName: {},
  MissingQuestion: {},
  TooFewOptions: { kind: ListKind, minimum: Schema.Int },
  TooManyLevels: { maximum: Schema.Int },
  MissingLabel: { kind: ListKind, index: Schema.Int },
  DuplicateLabel: { kind: ListKind, index: Schema.Int, label: Schema.String },
})
export type Issue = typeof Issue.Type

/** What the person should know about a draft but may keep. */
export const Warning = defineTaggedUnion({
  CatchAllLabel: { kind: ListKind, index: Schema.Int, label: Schema.String },
})
export type Warning = typeof Warning.Type

const normalise = (label: string): string => label.trim().toLowerCase()

const optionIssue = (
  list: ReadonlyArray<OptionDraft>,
  kind: ListKind,
  index: number,
): ReadonlyArray<Issue> => {
  const labels = Array.map(list, option => normalise(option.label))
  const label = Option.getOrElse(Array.get(labels, index), () => '')
  const original = Option.getOrElse(
    Option.map(Array.get(list, index), option => option.label),
    () => '',
  )
  if (String.isEmpty(label)) {
    return [Issue.MissingLabel({ kind, index })]
  }

  return Array.contains(Array.take(labels, index), label)
    ? [Issue.DuplicateLabel({ kind, index, label: original })]
    : []
}

const listIssues = (
  list: ReadonlyArray<OptionDraft>,
  kind: ListKind,
): ReadonlyArray<Issue> => {
  const count: ReadonlyArray<Issue> =
    list.length < MIN_OPTIONS
      ? [Issue.TooFewOptions({ kind, minimum: MIN_OPTIONS })]
      : []
  const limit: ReadonlyArray<Issue> =
    kind === 'Score' && list.length > MAX_LEVELS
      ? [Issue.TooManyLevels({ maximum: MAX_LEVELS })]
      : []
  const perOption = Array.flatMap(list, (_, index) =>
    optionIssue(list, kind, index),
  )

  return [...count, ...limit, ...perOption]
}

const textIssues = (draft: Draft): ReadonlyArray<Issue> => [
  ...(String.isEmpty(draft.name.trim()) ? [Issue.MissingName()] : []),
  ...(String.isEmpty(draft.question.trim()) ? [Issue.MissingQuestion()] : []),
]

/** The issues of the draft as it stands, for its selected kind only. */
export const issues = (draft: Draft): ReadonlyArray<Issue> => [
  ...textIssues(draft),
  ...Option.match(maybeListKind(draft), {
    onNone: (): ReadonlyArray<Issue> => [],
    onSome: kind => listIssues(listOf(draft, kind), kind),
  }),
]

export const isValid = (draft: Draft): boolean =>
  Array.isReadonlyArrayEmpty(issues(draft))

export const warnings = (draft: Draft): ReadonlyArray<Warning> =>
  Option.match(maybeListKind(draft), {
    onNone: (): ReadonlyArray<Warning> => [],
    onSome: kind =>
      Array.flatMap(
        listOf(draft, kind),
        (option, index): ReadonlyArray<Warning> =>
          isCatchAllLabel(option.label)
            ? [Warning.CatchAllLabel({ kind, index, label: option.label })]
            : [],
      ),
  })

const listNoun = (kind: ListKind): string =>
  Match.value(kind).pipe(
    Match.when('Choice', () => 'option'),
    Match.when('Score', () => 'level'),
    Match.exhaustive,
  )

export const describeIssue = (issue: Issue): string =>
  Issue.match(issue, {
    MissingName: () => 'Give the classifier a name.',
    MissingQuestion: () => 'Write the question.',
    TooFewOptions: ({ kind, minimum }) =>
      `Add at least ${minimum} ${listNoun(kind)}s.`,
    TooManyLevels: ({ maximum }) => `A scale has at most ${maximum} levels.`,
    MissingLabel: ({ kind, index }) =>
      `${listNoun(kind) === 'option' ? 'Option' : 'Level'} ${index + 1} needs a label.`,
    DuplicateLabel: ({ label }) => `"${label}" is used twice.`,
  })

export const describeWarning = (warning: Warning): string =>
  Warning.match(warning, {
    CatchAllLabel: ({ label }) =>
      `"${label}" reads as a catch-all, and Robotina tends to pick it too often. It works better without it.`,
  })

// TO A CLASSIFIER

const toChoiceOption = (option: OptionDraft): ChoiceOption => ({
  label: option.label.trim(),
  maybeDescription: Option.filter(
    Option.some(option.description.trim()),
    description => !String.isEmpty(description),
  ),
})

const nonEmpty = (text: string): Option.Option<string> =>
  Option.filter(Option.some(text.trim()), value => !String.isEmpty(value))

/** The kind the draft describes, texts trimmed and empty descriptions left out. */
export const toKind = (draft: Draft): Kind =>
  Match.value(draft.kind).pipe(
    Match.withReturnType<Kind>(),
    Match.when('Choice', () =>
      Kind.Choice({ options: Array.map(draft.options, toChoiceOption) }),
    ),
    Match.when('Score', () =>
      Kind.Score({ levels: Array.map(draft.levels, toChoiceOption) }),
    ),
    Match.when('YesNo', () =>
      Kind.YesNo({
        maybeYes: nonEmpty(draft.yes),
        maybeNo: nonEmpty(draft.no),
      }),
    ),
    Match.exhaustive,
  )

/**
 * The classifier the draft saves as. A new one starts at version 1; an
 * existing one keeps its version unless the question or the kind changed,
 * which bumps it so earlier verdicts read as stale.
 */
export const toClassifier = (
  draft: Draft,
  id: ClassifierId,
  maybeExisting: Option.Option<Classifier>,
  nowSeconds: number,
  takenHues: ReadonlyArray<number> = [],
): Classifier => {
  const next: Classifier = {
    id,
    name: draft.name.trim(),
    question: draft.question.trim(),
    kind: toKind(draft),
    isEnabled: draft.isEnabled,
    showsInChat: draft.showsInChat,
    hue: Option.match(maybeExisting, {
      onNone: () => ClassifierColor.pick(id, takenHues),
      onSome: existing => existing.hue,
    }),
    version: 1,
    updatedAt: nowSeconds,
  }

  return Option.match(maybeExisting, {
    onNone: () => next,
    onSome: existing =>
      modifyFields(next, {
        version: () =>
          isSameDefinition(existing, next)
            ? existing.version
            : existing.version + 1,
      }),
  })
}

/** Whether saving the draft over `existing` would bump its version. */
export const changesDefinition = (
  draft: Draft,
  existing: Classifier,
): boolean =>
  !isSameDefinition(
    existing,
    toClassifier(draft, existing.id, Option.none(), 0),
  )
