import {
  Array,
  Clock,
  Effect,
  Layer,
  Match,
  Option,
  Order,
  Record,
  Schema,
  String,
  SubscriptionRef,
  pipe,
} from 'effect'
import { LanguageModel } from 'effect/ai'
import { Command, ManagedResource, Submodel, Update } from 'foldkit'
import type { Attribute, Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import {
  TransformersClient,
  TransformersLanguageModel,
} from '@robotina/ai-transformers'
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Dialog,
  Disclosure,
  Empty,
  Icon,
  Input,
  Progress,
  Select,
  Skeleton,
  Spinner,
  Table,
  Textarea,
  Tint,
  Typography,
} from '@robotina/ui'

import { Engine, type EngineService, EngineState } from '../../ai/engine'
import type { ClassificationStoreError } from '../../classification/store'
import {
  type Decide,
  isModelCached,
  specOf,
  withDecide,
} from '../../classification/worker'
import {
  AppSettings,
  DEFAULTS,
  businessDescription,
  decisionModelId,
  maybeGeneratorModelId,
  modelName,
  withBusinessDescription,
  withGeneratorModel,
} from '../../domain/appSettings'
import {
  Classifier,
  ClassifierId,
  byName,
  findById,
} from '../../domain/classifier'
import * as ClassifierColor from '../../domain/classifierColor'
import {
  findTarget,
  targetAnswer,
  targetKey,
  targetLabel,
  targetsOf,
} from '../../domain/classifierFilter'
import * as ClassifierSample from '../../domain/classifierSample'
import * as ClassifierTest from '../../domain/classifierTest'
import { TestCase, TestCaseId } from '../../domain/classifierTest'
import { clock, dayKey } from '../../domain/messageTime'
import * as TestGeneration from '../../domain/testGeneration'
import { Candidate, Length } from '../../domain/testGeneration'
import { labelOf, strengthOf } from '../../domain/verdict'
import {
  classifierNewRouter,
  classifierTestsHref,
  settingsModelsRouter,
} from '../../route'
import { Database, type DatabaseService } from '../../whatsapp/database'

/**
 * The Run tests page of the Classifiers area: every classifier's examples in
 * one table, each with the answer the person expects, narrowed by a filter
 * to one classifier. Run scores what the table shows, each example against
 * its own classifier, with one load of the decision model. Two dialogs add
 * to the table: one to type an example, and one that asks a downloaded
 * language model to write some, one answer at a time, which the person keeps
 * or drops one by one. The business description and the language model
 * chosen there are remembered in the settings. An example remembers the classifier version it
 * ran under, so a saved edit to a question makes the table read as not run
 * until the next run.
 */

// MODEL

export const Loaded = defineTaggedUnion({
  Loading: {},
  Loaded: { tests: Schema.Array(TestCase) },
  Failed: { reason: Schema.String },
})
export type Loaded = typeof Loaded.Type

/** The "Add a test" form: `targetKey` is the key of one of the classifier's targets. */
export const Draft = Schema.Struct({
  classifierId: ClassifierId,
  text: Schema.String,
  context: Schema.String,
  targetKey: Schema.String,
})
export type Draft = typeof Draft.Type

export const AddState = defineTaggedUnion({
  Idle: {},
  Saving: {},
  Failed: { reason: Schema.String },
})
export type AddState = typeof AddState.Type

/** Why a run could not run. */
export const RunFailure = defineTaggedUnion({
  /** The chosen decision model is not in the browser; the page links to the Models page. */
  ModelNotDownloaded: { modelId: Schema.String },
  /** The engine is not running. */
  EngineUnavailable: {},
  Other: { reason: Schema.String },
})
export type RunFailure = typeof RunFailure.Type

export const RunState = defineTaggedUnion({
  Idle: {},
  /** `pending` waits its turn, first the one being answered now; `finished` has its result. */
  Running: {
    pending: Schema.Array(TestCaseId),
    finished: Schema.Array(TestCaseId),
  },
  Failed: { failure: RunFailure },
})
export type RunState = typeof RunState.Type

/** The language models of `GENERATOR_PREFERENCE` that are in the browser, once the engine was asked. */
export const LanguageModels = defineTaggedUnion({
  Checking: {},
  Checked: { downloaded: Schema.Array(Schema.String) },
})
export type LanguageModels = typeof LanguageModels.Type

export const GenerateFailure = defineTaggedUnion({
  EngineUnavailable: {},
  Other: { reason: Schema.String },
})
export type GenerateFailure = typeof GenerateFailure.Type

export const GenerateState = defineTaggedUnion({
  Idle: {},
  /**
   * The run under way: `pending` holds the answers still to write, the one
   * being written first, `candidates` what the others returned, and
   * `failedAnswers` the answers that returned nothing, with
   * `maybeReason` the last technical reason.
   */
  Generating: {
    modelId: Schema.String,
    classifier: Classifier,
    business: Schema.String,
    perAnswer: Schema.Int,
    length: Length,
    pending: Schema.Array(Schema.String),
    total: Schema.Int,
    candidates: Schema.Array(Candidate),
    failedAnswers: Schema.Array(Schema.String),
    maybeReason: Schema.Option(Schema.String),
  },
  /** The candidates, for the person to keep or drop; `maybeFailure` says why the last attempt to add the kept ones failed, `failedAnswers` which answers could not be written. */
  Reviewing: {
    candidates: Schema.Array(Candidate),
    failedAnswers: Schema.Array(Schema.String),
    maybeFailure: Schema.Option(Schema.String),
  },
  Adding: {
    candidates: Schema.Array(Candidate),
    failedAnswers: Schema.Array(Schema.String),
  },
  Failed: { failure: GenerateFailure },
})
export type GenerateState = typeof GenerateState.Type

export const Model = Schema.Struct({
  classifiers: Schema.Array(Classifier),
  /** The route's `?classifier`; one that names no classifier reads as no filter. */
  maybeFilter: Schema.Option(ClassifierId),
  loaded: Loaded,
  deleting: Schema.Array(TestCaseId),
  maybeDeleteFailure: Schema.Option(Schema.String),
  run: RunState,
  /** Which run is current: a result of an earlier one is still kept, but does not start the next test. */
  runAttempt: Schema.Int,
  addDialog: Dialog.Model,
  draft: Draft,
  isContextOpen: Schema.Boolean,
  add: AddState,
  generateDialog: Dialog.Model,
  generateClassifierId: ClassifierId,
  /** "Your business" as typed; it starts as the settings have it. */
  business: Schema.String,
  /** The language model the person chose; `None` leaves it to `GENERATOR_PREFERENCE`. */
  maybeGeneratorModelId: Schema.Option(Schema.String),
  languageModels: LanguageModels,
  isOptionsOpen: Schema.Boolean,
  /** The "Examples per answer" field as typed. */
  perAnswer: Schema.String,
  /** How much each message says; kept when the dialog reopens. */
  length: Length,
  generate: GenerateState,
  /** Which run the dialog is waiting for: a result for another one is dropped. */
  attempt: Schema.Int,
})
export type Model = typeof Model.Type

export const ADD_DIALOG_ID = 'classifier-add-test-dialog'

export const GENERATE_DIALOG_ID = 'classifier-generate-dialog'

// MESSAGE

export const Message = defineMessageUnion({
  CompletedLoadTests: { tests: Schema.Array(TestCase) },
  FailedLoadTests: { reason: Schema.String },
  ClickedRetryLoad: {},
  CompletedLoadSettings: {
    business: Schema.String,
    maybeGeneratorModelId: Schema.Option(Schema.String),
  },
  ClickedAddTest: {},
  GotAddDialogMessage: { message: Dialog.Message },
  SelectedAddClassifier: { id: ClassifierId },
  UpdatedDraftText: { value: Schema.String },
  UpdatedDraftContext: { value: Schema.String },
  ToggledContext: { isOpen: Schema.Boolean },
  SelectedExpected: { key: Schema.String },
  ClickedSaveTest: {},
  CompletedSaveTest: { test: TestCase },
  FailedSaveTest: { reason: Schema.String },
  ClickedDelete: { id: TestCaseId },
  CompletedDeleteTest: { id: TestCaseId },
  FailedDeleteTest: { id: TestCaseId, reason: Schema.String },
  ClickedRunTests: {},
  ClickedStopRun: {},
  CompletedRunTest: { attempt: Schema.Int, test: TestCase },
  FailedRunTest: { attempt: Schema.Int, failure: RunFailure },
  ClickedGenerate: {},
  GotGenerateDialogMessage: { message: Dialog.Message },
  CompletedCheckLanguageModels: { downloaded: Schema.Array(Schema.String) },
  SelectedGenerateClassifier: { id: ClassifierId },
  UpdatedBusiness: { value: Schema.String },
  ToggledOptions: { isOpen: Schema.Boolean },
  SelectedLanguageModel: { maybeModelId: Schema.Option(Schema.String) },
  UpdatedPerAnswer: { value: Schema.String },
  SelectedLength: { length: Length },
  ClickedStartGenerate: {},
  CompletedSaveGeneratorSettings: {},
  CompletedGenerateAnswer: {
    attempt: Schema.Int,
    answer: Schema.String,
    messages: Schema.Array(Schema.String),
  },
  FailedGenerateAnswer: {
    attempt: Schema.Int,
    answer: Schema.String,
    failure: GenerateFailure,
  },
  ToggledCandidate: { index: Schema.Int, isKept: Schema.Boolean },
  ClickedSelectAllCandidates: {},
  ClickedClearCandidates: {},
  ClickedAddGenerated: {},
  CompletedSaveGenerated: { tests: Schema.Array(TestCase) },
  FailedSaveGenerated: { reason: Schema.String },
})
export type Message = typeof Message.Type

// COMMAND

export type Requirements = DatabaseService | EngineService

type StoreFailure =
  | ManagedResource.ResourceNotAvailable
  | ClassificationStoreError

const DATABASE_NOT_OPEN = 'The database is not open yet.'

const TARGET_GONE =
  'That answer is no longer one of the classifier’s options. Pick another and add the test again.'

const CLASSIFIER_GONE =
  'That classifier no longer exists. Pick another and add the test again.'

const MILLIS_PER_SECOND = 1000

const describeStoreFailure = (failure: StoreFailure): string =>
  Match.value(failure).pipe(
    Match.tag('ResourceNotAvailable', () => DATABASE_NOT_OPEN),
    Match.tag('ClassificationStoreError', ({ reason }) => reason),
    Match.exhaustive,
  )

const recoverStoreWith =
  <Failed>(onFailure: (reason: string) => Failed) =>
  <Succeeded, R>(
    effect: Effect.Effect<Succeeded, StoreFailure, R>,
  ): Effect.Effect<Succeeded | Failed, never, R> =>
    effect.pipe(
      Effect.catch(failure =>
        Effect.succeed(onFailure(describeStoreFailure(failure))),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(onFailure(globalThis.String(defect))),
      ),
    )

const nowSeconds: Effect.Effect<number> = Clock.currentTimeMillis.pipe(
  Effect.map(millis => Math.floor(millis / MILLIS_PER_SECOND)),
)

const newId: Effect.Effect<TestCaseId> = Effect.sync(() => crypto.randomUUID())

const sentAtOf = (seconds: number): string =>
  `${dayKey(seconds)} ${clock(seconds)}`

/** A test with the classifier it names. */
type Row = Readonly<{ classifier: Classifier; test: TestCase }>

/** The tests whose classifier is among `classifiers`, each with it; a test of a classifier that is gone is left out. */
const rowsOf = (
  classifiers: ReadonlyArray<Classifier>,
  tests: ReadonlyArray<TestCase>,
): ReadonlyArray<Row> =>
  pipe(
    tests,
    Array.map(test =>
      Option.map(
        findById(classifiers, test.classifierId),
        (classifier): Row => ({ classifier, test }),
      ),
    ),
    Array.getSomes,
  )

/** By the classifier's name, then by creation, so a classifier's tests stay together. */
const byRow: Order.Order<Row> = Order.combine(
  Order.mapInput(byName, (row: Row) => row.classifier),
  Order.mapInput(ClassifierTest.byCreation, (row: Row) => row.test),
)

/** Reads every test of every classifier. */
export const LoadTests = Command.define('LoadTests', {
  messages: [Message.CompletedLoadTests, Message.FailedLoadTests],
  execute: Database.get.pipe(
    Effect.flatMap(({ classification }) => classification.tests),
    Effect.map(tests => Message.CompletedLoadTests({ tests })),
    recoverStoreWith(reason => Message.FailedLoadTests({ reason })),
  ),
})

/** Reads the business description and the language model the settings remember; a store that cannot be read reads as the defaults. */
export const LoadSettings = Command.define('LoadSettings', {
  messages: [Message.CompletedLoadSettings],
  execute: Database.get.pipe(
    Effect.flatMap(({ settings }) => SubscriptionRef.get(settings.settings)),
    Effect.catch(() => Effect.succeed(DEFAULTS)),
    Effect.catchDefect(() => Effect.succeed(DEFAULTS)),
    Effect.map(settings =>
      Message.CompletedLoadSettings({
        business: businessDescription(settings),
        maybeGeneratorModelId: maybeGeneratorModelId(settings),
      }),
    ),
  ),
})

/** Keeps the draft as a typed case of the classifier: a fresh id and the clock's time are read here. */
export const SaveTest = Command.define('SaveTest', {
  args: { classifier: Classifier, draft: Draft },
  messages: [Message.CompletedSaveTest, Message.FailedSaveTest],
  execute: ({ classifier, draft }) =>
    Option.match(findTarget(classifier, draft.targetKey), {
      onNone: () =>
        Effect.succeed(Message.FailedSaveTest({ reason: TARGET_GONE })),
      onSome: expected =>
        Effect.gen(function* () {
          const id = yield* newId
          const createdAt = yield* nowSeconds
          const test = ClassifierTest.make({
            id,
            classifierId: classifier.id,
            text: draft.text,
            context: draft.context,
            expected,
            source: 'Typed',
            createdAt,
          })
          const { classification } = yield* Database.get
          yield* classification.saveTests([test])

          return Message.CompletedSaveTest({ test })
        }).pipe(recoverStoreWith(reason => Message.FailedSaveTest({ reason }))),
    }),
})

/** Forgets the case. */
export const DeleteTest = Command.define('DeleteTest', {
  args: { id: TestCaseId },
  messages: [Message.CompletedDeleteTest, Message.FailedDeleteTest],
  execute: ({ id }) =>
    Database.get.pipe(
      Effect.flatMap(({ classification }) => classification.deleteTest(id)),
      Effect.as(Message.CompletedDeleteTest({ id })),
      recoverStoreWith(reason => Message.FailedDeleteTest({ id, reason })),
    ),
})

type RunMessage =
  | typeof Message.CompletedRunTest.Type
  | typeof Message.FailedRunTest.Type

const scoreOne = (decide: Decide, row: Row): Effect.Effect<TestCase> =>
  Effect.gen(function* () {
    const seconds = yield* nowSeconds
    const input = ClassifierSample.toInput(
      ClassifierTest.toSample(row.test),
      sentAtOf(seconds),
    )
    const answers = yield* decide(input, [row.classifier])

    return ClassifierTest.judge(
      row.test,
      row.classifier,
      Option.flatten(Record.get(answers, row.classifier.id)),
    )
  }).pipe(
    Effect.catch(error =>
      Effect.succeed(
        ClassifierTest.markErrored(row.test, row.classifier, error.message),
      ),
    ),
  )

/** The decision model the settings name, read when the run starts so a switch on the Classifiers page counts at once. */
const chosenModelId: Effect.Effect<string, RunFailure, DatabaseService> =
  Database.get.pipe(
    Effect.flatMap(({ settings }) => SubscriptionRef.get(settings.settings)),
    Effect.map(decisionModelId),
    Effect.catchTag('ResourceNotAvailable', () =>
      Effect.fail(RunFailure.Other({ reason: DATABASE_NOT_OPEN })),
    ),
  )

const runOne = (
  engine: Engine,
  row: Row,
): Effect.Effect<TestCase, RunFailure, DatabaseService> =>
  Effect.gen(function* () {
    const modelId = yield* chosenModelId
    const isCached = yield* isModelCached(engine, modelId)
    if (!isCached) {
      return yield* Effect.fail(RunFailure.ModelNotDownloaded({ modelId }))
    }

    const judged = yield* withDecide(engine, modelId, decide =>
      scoreOne(decide, row),
    ).pipe(
      Effect.catch(error =>
        Effect.fail(RunFailure.Other({ reason: error.message })),
      ),
    )
    const { classification } = yield* Database.get.pipe(
      Effect.catch(failure =>
        Effect.fail(
          RunFailure.Other({ reason: describeStoreFailure(failure) }),
        ),
      ),
    )
    yield* classification
      .saveTests([judged])
      .pipe(
        Effect.catch(failure =>
          Effect.fail(
            RunFailure.Other({ reason: describeStoreFailure(failure) }),
          ),
        ),
      )

    return judged
  })

/** Scores one test against its classifier as it is now, on or off, and stores what it said. A run issues one per test, so each result shows as it arrives; the engine keeps the model resident between them. */
export const RunTest = Command.define('RunTest', {
  args: { classifier: Classifier, test: TestCase, attempt: Schema.Int },
  messages: [Message.CompletedRunTest, Message.FailedRunTest],
  execute: ({ classifier, test, attempt }) =>
    Engine.get.pipe(
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.fail(RunFailure.EngineUnavailable()),
      ),
      Effect.flatMap(engine => runOne(engine, { classifier, test })),
      Effect.map((judged): RunMessage =>
        Message.CompletedRunTest({ attempt, test: judged }),
      ),
      Effect.catch(failure =>
        Effect.succeed<RunMessage>(Message.FailedRunTest({ attempt, failure })),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed<RunMessage>(
          Message.FailedRunTest({
            attempt,
            failure: RunFailure.Other({ reason: globalThis.String(defect) }),
          }),
        ),
      ),
    ),
})

/** Asks the engine which language models of `GENERATOR_PREFERENCE` are downloaded, best first; none when the engine cannot answer. */
export const CheckLanguageModels = Command.define('CheckLanguageModels', {
  messages: [Message.CompletedCheckLanguageModels],
  execute: Engine.get.pipe(
    Effect.flatMap(engine =>
      Effect.forEach(TestGeneration.GENERATOR_PREFERENCE, modelId =>
        isModelCached(engine, modelId).pipe(
          Effect.map(isCached =>
            isCached ? Option.some(modelId) : Option.none<string>(),
          ),
        ),
      ),
    ),
    Effect.map(checked =>
      Message.CompletedCheckLanguageModels({
        downloaded: Array.getSomes(checked),
      }),
    ),
    Effect.catch(() =>
      Effect.succeed(Message.CompletedCheckLanguageModels({ downloaded: [] })),
    ),
    Effect.catchDefect(() =>
      Effect.succeed(Message.CompletedCheckLanguageModels({ downloaded: [] })),
    ),
  ),
})

const isSameSettings = Schema.toEquivalence(AppSettings)

/** Remembers the business description and the language model chosen, reading the settings now and writing them only when either changed; a failed write only costs the memory. */
export const SaveGeneratorSettings = Command.define('SaveGeneratorSettings', {
  args: {
    description: Schema.String,
    maybeModelId: Schema.Option(Schema.String),
  },
  messages: [Message.CompletedSaveGeneratorSettings],
  execute: ({ description, maybeModelId }) =>
    Database.get.pipe(
      Effect.flatMap(({ settings }) =>
        SubscriptionRef.get(settings.settings).pipe(
          Effect.flatMap(current => {
            const next = withGeneratorModel(
              withBusinessDescription(current, description),
              maybeModelId,
            )

            return isSameSettings(current, next)
              ? Effect.void
              : settings.save(next)
          }),
        ),
      ),
      Effect.as(Message.CompletedSaveGeneratorSettings()),
      Effect.catch(() =>
        Effect.succeed(Message.CompletedSaveGeneratorSettings()),
      ),
      Effect.catchDefect(() =>
        Effect.succeed(Message.CompletedSaveGeneratorSettings()),
      ),
    ),
})

const ANSWER_UNKNOWN = 'The classifier does not list that answer any more.'

/** Asks the language model for `count` messages that get one answer, constrained to the object `outputOf` builds, and reads them back. */
const generateWith = (
  engine: Engine,
  modelId: string,
  answer: TestGeneration.Answer,
  classifier: Classifier,
  business: string,
  count: number,
  length: Length,
): Effect.Effect<ReadonlyArray<string>, GenerateFailure> => {
  const spec = specOf(modelId)

  return LanguageModel.generateObject({
    prompt: TestGeneration.prompt({
      classifier,
      answer,
      business,
      count,
      length,
    }),
    schema: TestGeneration.outputOf(count),
    objectName: 'messages',
  }).pipe(
    Effect.map(response => TestGeneration.messagesOf(response.value, count)),
    Effect.provide(
      TransformersLanguageModel.layer({
        model: modelId,
        config: {
          ...(spec.dtype === undefined ? {} : { dtype: spec.dtype }),
          enableThinking: false,
          generation: {
            doSample: true,
            temperature: 0.8,
            topP: 0.95,
            repetitionPenalty: 1.1,
            maxNewTokens: TestGeneration.maxTokensFor(count, length),
          },
        },
      }).pipe(Layer.provide(Layer.succeed(TransformersClient, engine.client))),
    ),
    Effect.catch(error =>
      Effect.fail(GenerateFailure.Other({ reason: error.message })),
    ),
  )
}

/** Writes `count` messages that get one answer of the classifier with the language model, briefed with the business description; `attempt` comes back with the result. */
export const GenerateAnswer = Command.define('GenerateAnswer', {
  args: {
    classifier: Classifier,
    modelId: Schema.String,
    answer: Schema.String,
    business: Schema.String,
    count: Schema.Int,
    length: Length,
    attempt: Schema.Int,
  },
  messages: [Message.CompletedGenerateAnswer, Message.FailedGenerateAnswer],
  execute: ({
    classifier,
    modelId,
    answer,
    business,
    count,
    length,
    attempt,
  }) =>
    Engine.get.pipe(
      Effect.catchTag('ResourceNotAvailable', () =>
        Effect.fail(GenerateFailure.EngineUnavailable()),
      ),
      Effect.flatMap(engine =>
        Option.match(
          Array.findFirst(
            TestGeneration.answersOf(classifier),
            candidate => candidate.label === answer,
          ),
          {
            onNone: () =>
              Effect.fail(GenerateFailure.Other({ reason: ANSWER_UNKNOWN })),
            onSome: found =>
              generateWith(
                engine,
                modelId,
                found,
                classifier,
                business,
                count,
                length,
              ),
          },
        ),
      ),
      Effect.map(messages =>
        Message.CompletedGenerateAnswer({ attempt, answer, messages }),
      ),
      Effect.catch(failure =>
        Effect.succeed(
          Message.FailedGenerateAnswer({ attempt, answer, failure }),
        ),
      ),
      Effect.catchDefect(defect =>
        Effect.succeed(
          Message.FailedGenerateAnswer({
            attempt,
            answer,
            failure: GenerateFailure.Other({
              reason: globalThis.String(defect),
            }),
          }),
        ),
      ),
    ),
})

/** Keeps the kept candidates as generated cases of the classifier: fresh ids and the clock's time are read here. */
export const SaveGenerated = Command.define('SaveGenerated', {
  args: { classifier: Classifier, candidates: Schema.Array(Candidate) },
  messages: [Message.CompletedSaveGenerated, Message.FailedSaveGenerated],
  execute: ({ classifier, candidates }) =>
    Effect.gen(function* () {
      const createdAt = yield* nowSeconds
      const tests = yield* Effect.forEach(
        TestGeneration.keptOf(candidates),
        candidate =>
          newId.pipe(
            Effect.map(id =>
              ClassifierTest.make({
                id,
                classifierId: classifier.id,
                text: candidate.text,
                context: '',
                expected: candidate.expected,
                source: 'Generated',
                createdAt,
              }),
            ),
          ),
      )
      const { classification } = yield* Database.get
      yield* classification.saveTests(tests)

      return Message.CompletedSaveGenerated({ tests })
    }).pipe(
      recoverStoreWith(reason => Message.FailedSaveGenerated({ reason })),
    ),
})

// INIT

export type UpdateReturn = Update.Return<Model, Message, Requirements>

const firstTargetKey = (classifier: Classifier): string =>
  Option.match(Array.head(targetsOf(classifier)), {
    onNone: () => '',
    onSome: targetKey,
  })

const firstTargetKeyOf = (
  classifiers: ReadonlyArray<Classifier>,
  classifierId: ClassifierId,
): string =>
  Option.match(findById(classifiers, classifierId), {
    onNone: () => '',
    onSome: firstTargetKey,
  })

const shownFilter = (model: Model): Option.Option<Classifier> =>
  Option.flatMap(model.maybeFilter, id => findById(model.classifiers, id))

/** The classifier a dialog starts on: the filter's, else the first by name; empty without any. */
const defaultClassifierId = (
  classifiers: ReadonlyArray<Classifier>,
  maybeFilter: Option.Option<ClassifierId>,
): ClassifierId =>
  Option.match(
    Option.flatMap(maybeFilter, id => findById(classifiers, id)),
    {
      onSome: ({ id }) => id,
      onNone: () =>
        Option.match(Array.head(Array.sort(classifiers, byName)), {
          onNone: () => '',
          onSome: ({ id }) => id,
        }),
    },
  )

const freshDraft = (
  classifiers: ReadonlyArray<Classifier>,
  maybeFilter: Option.Option<ClassifierId>,
): Draft => {
  const classifierId = defaultClassifierId(classifiers, maybeFilter)

  return {
    classifierId,
    text: '',
    context: '',
    targetKey: firstTargetKeyOf(classifiers, classifierId),
  }
}

export const init = (
  classifiers: ReadonlyArray<Classifier>,
  maybeFilter: Option.Option<ClassifierId>,
): UpdateReturn => ({
  model: {
    classifiers,
    maybeFilter,
    loaded: Loaded.Loading(),
    deleting: [],
    maybeDeleteFailure: Option.none(),
    run: RunState.Idle(),
    runAttempt: 0,
    addDialog: Dialog.init({ id: ADD_DIALOG_ID, isAnimated: true }),
    draft: freshDraft(classifiers, maybeFilter),
    isContextOpen: false,
    add: AddState.Idle(),
    generateDialog: Dialog.init({ id: GENERATE_DIALOG_ID, isAnimated: true }),
    generateClassifierId: defaultClassifierId(classifiers, maybeFilter),
    business: '',
    maybeGeneratorModelId: Option.none(),
    languageModels: LanguageModels.Checking(),
    isOptionsOpen: false,
    perAnswer: globalThis.String(TestGeneration.DEFAULT_PER_ANSWER),
    length: TestGeneration.DEFAULT_LENGTH,
    generate: GenerateState.Idle(),
    attempt: 0,
  },
  commands: [LoadTests(), LoadSettings()],
})

/** A dialog's classifier that no longer exists moves to the default one, and a draft target it no longer offers to the first. */
const settleSelections = (model: Model): Model => {
  const fallbackId = defaultClassifierId(model.classifiers, model.maybeFilter)
  const existingOr = (id: ClassifierId): ClassifierId =>
    Option.isSome(findById(model.classifiers, id)) ? id : fallbackId

  return modifyFields(model, {
    generateClassifierId: existingOr,
    draft: draft => {
      const classifierId = existingOr(draft.classifierId)
      const isTargetOffered = Option.exists(
        findById(model.classifiers, classifierId),
        classifier => Option.isSome(findTarget(classifier, draft.targetKey)),
      )

      return modifyFields(draft, {
        classifierId: () => classifierId,
        targetKey: key =>
          isTargetOffered
            ? key
            : firstTargetKeyOf(model.classifiers, classifierId),
      })
    },
  })
}

/** The list was read again, a save having changed a classifier or added or removed one: outcomes of earlier versions read as not run by themselves. */
export const receiveClassifiers = (
  model: Model,
  classifiers: ReadonlyArray<Classifier>,
): Model =>
  settleSelections(modifyFields(model, { classifiers: () => classifiers }))

/** The route's `?classifier` changed. */
export const receiveFilter = (
  model: Model,
  maybeFilter: Option.Option<ClassifierId>,
): Model =>
  settleSelections(modifyFields(model, { maybeFilter: () => maybeFilter }))

// UPDATE

const editDraft = (model: Model, onDraft: (draft: Draft) => Draft): Model =>
  modifyFields(model, { draft: onDraft })

const modifyTests = (
  model: Model,
  onTests: (tests: ReadonlyArray<TestCase>) => ReadonlyArray<TestCase>,
): Model =>
  modifyFields(model, {
    loaded: loaded =>
      Loaded.matchOrElse<Loaded>(
        loaded,
        { Loaded: ({ tests }) => Loaded.Loaded({ tests: onTests(tests) }) },
        () => loaded,
      ),
  })

const loadedTests = (model: Model): Option.Option<ReadonlyArray<TestCase>> =>
  Loaded.matchOrElse<Option.Option<ReadonlyArray<TestCase>>>(
    model.loaded,
    { Loaded: ({ tests }) => Option.some(tests) },
    () => Option.none(),
  )

const matchesFilter = (model: Model, classifier: Classifier): boolean =>
  Option.match(shownFilter(model), {
    onNone: () => true,
    onSome: filter => filter.id === classifier.id,
  })

/** What the table shows: the tests of the classifiers that exist, under the filter, by classifier and then by creation. */
const shownRows = (model: Model): ReadonlyArray<Row> =>
  Option.match(loadedTests(model), {
    onNone: () => Array.empty<Row>(),
    onSome: tests =>
      pipe(
        rowsOf(model.classifiers, tests),
        Array.filter(row => matchesFilter(model, row.classifier)),
        Array.sort(byRow),
      ),
  })

const isSaving = (model: Model): boolean =>
  AddState.matchOrElse<boolean>(model.add, { Saving: () => true }, () => false)

const isRunning = (model: Model): boolean =>
  RunState.matchOrElse<boolean>(model.run, { Running: () => true }, () => false)

const upsertTest = (
  tests: ReadonlyArray<TestCase>,
  test: TestCase,
): ReadonlyArray<TestCase> =>
  Array.some(tests, ({ id }) => id === test.id)
    ? Array.map(tests, current => (current.id === test.id ? test : current))
    : Array.append(tests, test)

const replaceById = (
  tests: ReadonlyArray<TestCase>,
  replacements: ReadonlyArray<TestCase>,
): ReadonlyArray<TestCase> =>
  Array.map(tests, current =>
    Option.getOrElse(
      Array.findFirst(replacements, ({ id }) => id === current.id),
      () => current,
    ),
  )

const withoutId = (
  ids: ReadonlyArray<TestCaseId>,
  id: TestCaseId,
): ReadonlyArray<TestCaseId> => Array.filter(ids, current => current !== id)

// THE ADD DIALOG

const addDialogFold = {
  read: (model: Model) => Option.some(model.addDialog),
  write: (model: Model, nextAddDialog: Dialog.Model): Model =>
    modifyFields(model, { addDialog: () => nextAddDialog }),
  toParentMessage: (message: Dialog.Message): Message =>
    Message.GotAddDialogMessage({ message }),
  foldOutMessage: Dialog.OutMessage.match<Update.Step<Model, Message>>({
    Opened: () => stepModel => ({ model: stepModel }),
    Closed: () => stepModel => ({
      model: modifyFields(stepModel, { add: () => AddState.Idle() }),
    }),
  }),
}

const foldAddDialog = Update.foldChild({
  update: Dialog.update,
  ...addDialogFold,
})

const openAddDialog = Update.foldChildStep({
  update: Dialog.open,
  ...addDialogFold,
})

const closeAddDialog = Update.foldChildStep({
  update: Dialog.close,
  ...addDialogFold,
})

/** Opens the dialog on a blank form, on the filter's classifier or the first by name. */
const clickAddTest = (model: Model): UpdateReturn =>
  Array.isReadonlyArrayEmpty(model.classifiers)
    ? { model }
    : openAddDialog(
        modifyFields(model, {
          draft: () => freshDraft(model.classifiers, model.maybeFilter),
          isContextOpen: () => false,
          add: () => AddState.Idle(),
        }),
      )

const selectAddClassifier = (model: Model, id: ClassifierId): Model =>
  Option.isSome(findById(model.classifiers, id))
    ? editDraft(model, draft =>
        modifyFields(draft, {
          classifierId: () => id,
          targetKey: () => firstTargetKeyOf(model.classifiers, id),
        }),
      )
    : model

const selectExpected = (model: Model, key: string): Model =>
  Option.exists(findById(model.classifiers, model.draft.classifierId), cl =>
    Option.isSome(findTarget(cl, key)),
  )
    ? editDraft(model, draft => modifyFields(draft, { targetKey: () => key }))
    : model

const saveTest = (model: Model): UpdateReturn =>
  Option.match(findById(model.classifiers, model.draft.classifierId), {
    onNone: () => ({
      model: modifyFields(model, {
        add: () => AddState.Failed({ reason: CLASSIFIER_GONE }),
      }),
    }),
    onSome: classifier =>
      ClassifierTest.hasText(model.draft.text) && !isSaving(model)
        ? {
            model: modifyFields(model, { add: () => AddState.Saving() }),
            commands: [SaveTest({ classifier, draft: model.draft })],
          }
        : { model },
  })

const completeSaveTest = (model: Model, test: TestCase): UpdateReturn =>
  closeAddDialog(
    modifyFields(
      modifyTests(model, tests => upsertTest(tests, test)),
      { add: () => AddState.Idle() },
    ),
  )

// RUNNING AND DELETING

const maybeRunningState = (
  model: Model,
): Option.Option<
  Readonly<{
    pending: ReadonlyArray<TestCaseId>
    finished: ReadonlyArray<TestCaseId>
  }>
> =>
  RunState.matchOrElse(
    model.run,
    { Running: ({ pending, finished }) => Option.some({ pending, finished }) },
    () => Option.none(),
  )

/** Every test with its classifier, whatever the filter shows: a run goes on when the filter changes. */
const allRows = (model: Model): ReadonlyArray<Row> =>
  Option.match(loadedTests(model), {
    onNone: () => [],
    onSome: tests => rowsOf(model.classifiers, tests),
  })

/** Issues the next test still there; a run with none left is over. */
const continueRun = (
  model: Model,
  pending: ReadonlyArray<TestCaseId>,
  finished: ReadonlyArray<TestCaseId>,
): UpdateReturn => {
  const rows = allRows(model)
  const remaining = Array.filter(pending, id =>
    Array.some(rows, ({ test }) => test.id === id),
  )

  return Option.match(
    Option.flatMap(Array.head(remaining), id =>
      Array.findFirst(rows, ({ test }) => test.id === id),
    ),
    {
      onNone: () => ({
        model: modifyFields(model, { run: () => RunState.Idle() }),
      }),
      onSome: ({ classifier, test }) => ({
        model: modifyFields(model, {
          run: () => RunState.Running({ pending: remaining, finished }),
        }),
        commands: [RunTest({ classifier, test, attempt: model.runAttempt })],
      }),
    },
  )
}

const runTests = (model: Model): UpdateReturn => {
  const rows = shownRows(model)

  return Array.isReadonlyArrayEmpty(rows) || isRunning(model)
    ? { model }
    : continueRun(
        modifyFields(model, { runAttempt: attempt => attempt + 1 }),
        Array.map(rows, ({ test }) => test.id),
        [],
      )
}

/** A result is always kept, since the store holds it already; only the current run's answer to the test it is waiting for moves on to the next. */
const receiveRunTest = (
  model: Model,
  attempt: number,
  test: TestCase,
): UpdateReturn => {
  const next = modifyTests(model, current => replaceById(current, [test]))

  return Option.match(
    Option.filter(
      maybeRunningState(model),
      ({ pending }) =>
        attempt === model.runAttempt &&
        Option.contains(Array.head(pending), test.id),
    ),
    {
      onNone: () => ({ model: next }),
      onSome: ({ pending, finished }) =>
        continueRun(
          next,
          Array.drop(pending, 1),
          Array.append(finished, test.id),
        ),
    },
  )
}

const stopRun = (model: Model): UpdateReturn => ({
  model: isRunning(model)
    ? modifyFields(model, {
        run: () => RunState.Idle(),
        runAttempt: attempt => attempt + 1,
      })
    : model,
})

const deleteTest = (model: Model, id: TestCaseId): UpdateReturn =>
  Array.contains(model.deleting, id)
    ? { model }
    : {
        model: modifyFields(model, {
          deleting: deleting => Array.append(deleting, id),
          maybeDeleteFailure: () => Option.none(),
        }),
        commands: [DeleteTest({ id })],
      }

const retryLoad = (model: Model): UpdateReturn =>
  Loaded.matchOrElse<UpdateReturn>(
    model.loaded,
    {
      Failed: () => ({
        model: modifyFields(model, { loaded: () => Loaded.Loading() }),
        commands: [LoadTests()],
      }),
    },
    () => ({ model }),
  )

// THE GENERATOR

const setGenerate = (model: Model, generate: GenerateState): Model =>
  modifyFields(model, { generate: () => generate })

const generateDialogFold = {
  read: (model: Model) => Option.some(model.generateDialog),
  write: (model: Model, nextGenerateDialog: Dialog.Model): Model =>
    modifyFields(model, { generateDialog: () => nextGenerateDialog }),
  toParentMessage: (message: Dialog.Message): Message =>
    Message.GotGenerateDialogMessage({ message }),
  foldOutMessage: Dialog.OutMessage.match<Update.Step<Model, Message>>({
    Opened: () => stepModel => ({ model: stepModel }),
    Closed: () => stepModel => ({
      model: setGenerate(stepModel, GenerateState.Idle()),
    }),
  }),
}

const foldGenerateDialog = Update.foldChild({
  update: Dialog.update,
  ...generateDialogFold,
})

const openGenerateDialog = Update.foldChildStep({
  update: Dialog.open,
  ...generateDialogFold,
})

const closeGenerateDialog = Update.foldChildStep({
  update: Dialog.close,
  ...generateDialogFold,
})

const downloadedModels = (model: Model): ReadonlyArray<string> =>
  LanguageModels.matchOrElse<ReadonlyArray<string>>(
    model.languageModels,
    { Checked: ({ downloaded }) => downloaded },
    () => [],
  )

/** The language model the dialog will write with: the chosen one when it is downloaded, else the best downloaded one. */
const resolvedGenerator = (model: Model): Option.Option<string> =>
  TestGeneration.resolveGenerator(
    model.maybeGeneratorModelId,
    downloadedModels(model),
  )

const generateClassifier = (model: Model): Option.Option<Classifier> =>
  findById(model.classifiers, model.generateClassifierId)

const isSettingUp = (model: Model): boolean =>
  GenerateState.matchOrElse<boolean>(
    model.generate,
    { Idle: () => true, Failed: () => true },
    () => false,
  )

/** Whether the dialog may start writing: a classifier, a language model, a count that parses, and nothing under way. */
const canStartGenerate = (model: Model): boolean =>
  Option.isSome(generateClassifier(model)) &&
  Option.isSome(resolvedGenerator(model)) &&
  Option.isSome(TestGeneration.parsePerAnswer(model.perAnswer)) &&
  GenerateState.matchOrElse<boolean>(
    model.generate,
    { Idle: () => true, Failed: () => true, Reviewing: () => true },
    () => false,
  )

const clickGenerate = (model: Model): UpdateReturn => {
  if (Array.isReadonlyArrayEmpty(model.classifiers)) {
    return { model }
  }

  const generateOpen = openGenerateDialog(
    modifyFields(model, {
      generateClassifierId: () =>
        defaultClassifierId(model.classifiers, model.maybeFilter),
      languageModels: () => LanguageModels.Checking(),
      generate: () => GenerateState.Idle(),
    }),
  )

  return {
    model: generateOpen.model,
    commands: [...(generateOpen.commands ?? []), CheckLanguageModels()],
  }
}

type Generating = Extract<GenerateState, { _tag: 'Generating' }>

const generateAnswerCommand = (
  generating: Generating,
  answer: string,
  attempt: number,
) =>
  GenerateAnswer({
    classifier: generating.classifier,
    modelId: generating.modelId,
    answer,
    business: generating.business,
    count: generating.perAnswer,
    length: generating.length,
    attempt,
  })

const startGenerate = (model: Model): UpdateReturn =>
  Option.match(
    Option.all([
      generateClassifier(model),
      resolvedGenerator(model),
      TestGeneration.parsePerAnswer(model.perAnswer),
    ]),
    {
      onNone: () => ({ model }),
      onSome: ([classifier, modelId, perAnswer]) => {
        const answers = Array.map(
          TestGeneration.answersOf(classifier),
          ({ label }) => label,
        )

        return canStartGenerate(model)
          ? Array.match(answers, {
              onEmpty: () => ({ model }),
              onNonEmpty: pending => {
                const attempt = model.attempt + 1
                const generating = GenerateState.Generating({
                  modelId,
                  classifier,
                  business: model.business,
                  perAnswer,
                  length: model.length,
                  pending,
                  total: pending.length,
                  candidates: [],
                  failedAnswers: [],
                  maybeReason: Option.none(),
                })

                return {
                  model: modifyFields(setGenerate(model, generating), {
                    attempt: () => attempt,
                  }),
                  commands: [
                    generateAnswerCommand(
                      generating,
                      Array.headNonEmpty(pending),
                      attempt,
                    ),
                    SaveGeneratorSettings({
                      description: model.business,
                      maybeModelId: model.maybeGeneratorModelId,
                    }),
                  ],
                }
              },
            })
          : { model }
      },
    },
  )

const selectGenerateClassifier = (model: Model, id: ClassifierId): Model =>
  Option.isSome(findById(model.classifiers, id)) && isSettingUp(model)
    ? modifyFields(model, { generateClassifierId: () => id })
    : model

const selectLanguageModel = (
  model: Model,
  maybeModelId: Option.Option<string>,
): Model =>
  Option.match(maybeModelId, {
    onNone: () =>
      modifyFields(model, { maybeGeneratorModelId: () => maybeModelId }),
    onSome: modelId =>
      Array.contains(downloadedModels(model), modelId)
        ? modifyFields(model, { maybeGeneratorModelId: () => maybeModelId })
        : model,
  })

const NOTHING_USABLE = 'No usable message came back.'

/** The run under way when `attempt` is the current one and `answer` is the one being written; a late or stale result finds none. */
const generatingFor = (
  model: Model,
  attempt: number,
  answer: string,
): Option.Option<Generating> =>
  attempt === model.attempt
    ? GenerateState.matchOrElse<Option.Option<Generating>>(
        model.generate,
        {
          Generating: generating =>
            Option.exists(
              Array.head(generating.pending),
              current => current === answer,
            )
              ? Option.some(generating)
              : Option.none(),
        },
        () => Option.none(),
      )
    : Option.none()

const finishedRun = (generating: Generating): GenerateState =>
  Array.isReadonlyArrayEmpty(generating.candidates) &&
  Array.isReadonlyArrayNonEmpty(generating.failedAnswers)
    ? GenerateState.Failed({
        failure: GenerateFailure.Other({
          reason: Option.getOrElse(
            generating.maybeReason,
            () => NOTHING_USABLE,
          ),
        }),
      })
    : GenerateState.Reviewing({
        candidates: generating.candidates,
        failedAnswers: generating.failedAnswers,
        maybeFailure: Option.none(),
      })

/** Asks for the next answer, or ends the run when none is left. */
const continueGenerate = (model: Model, generating: Generating): UpdateReturn =>
  Array.match(generating.pending, {
    onEmpty: () => ({ model: setGenerate(model, finishedRun(generating)) }),
    onNonEmpty: pending => ({
      model: setGenerate(model, generating),
      commands: [
        generateAnswerCommand(
          generating,
          Array.headNonEmpty(pending),
          model.attempt,
        ),
      ],
    }),
  })

const withoutCurrent = (generating: Generating): Generating =>
  modifyFields(generating, { pending: pending => Array.drop(pending, 1) })

const noteFailedAnswer = (
  generating: Generating,
  answer: string,
  maybeReason: Option.Option<string>,
): Generating =>
  modifyFields(withoutCurrent(generating), {
    failedAnswers: failed => [...failed, answer],
    maybeReason: current => Option.orElse(maybeReason, () => current),
  })

const completeAnswer = (
  model: Model,
  attempt: number,
  answer: string,
  messages: ReadonlyArray<string>,
): UpdateReturn =>
  Option.match(generatingFor(model, attempt, answer), {
    onNone: () => ({ model }),
    onSome: generating => {
      const added = TestGeneration.candidatesOf({
        answer,
        messages,
        startIndex: generating.candidates.length,
        seen: Array.map(generating.candidates, ({ text }) => text),
      })

      return continueGenerate(
        model,
        Array.match(added, {
          onEmpty: () => noteFailedAnswer(generating, answer, Option.none()),
          onNonEmpty: () =>
            modifyFields(withoutCurrent(generating), {
              candidates: candidates => [...candidates, ...added],
            }),
        }),
      )
    },
  })

const failAnswer = (
  model: Model,
  attempt: number,
  answer: string,
  failure: GenerateFailure,
): UpdateReturn =>
  Option.match(generatingFor(model, attempt, answer), {
    onNone: () => ({ model }),
    onSome: generating =>
      GenerateFailure.match<UpdateReturn>(failure, {
        EngineUnavailable: () => ({
          model: setGenerate(model, GenerateState.Failed({ failure })),
        }),
        Other: ({ reason }) =>
          continueGenerate(
            model,
            noteFailedAnswer(generating, answer, Option.some(reason)),
          ),
      }),
  })

const modifyCandidates = (
  model: Model,
  onCandidates: (
    candidates: ReadonlyArray<Candidate>,
  ) => ReadonlyArray<Candidate>,
): Model =>
  GenerateState.matchOrElse<Model>(
    model.generate,
    {
      Reviewing: ({ candidates, failedAnswers, maybeFailure }) =>
        setGenerate(
          model,
          GenerateState.Reviewing({
            candidates: onCandidates(candidates),
            failedAnswers,
            maybeFailure,
          }),
        ),
    },
    () => model,
  )

const addGenerated = (model: Model): UpdateReturn =>
  GenerateState.matchOrElse<UpdateReturn>(
    model.generate,
    {
      Reviewing: ({ candidates, failedAnswers }) =>
        Option.match(generateClassifier(model), {
          onNone: () => ({ model }),
          onSome: classifier =>
            Array.isReadonlyArrayEmpty(TestGeneration.keptOf(candidates))
              ? { model }
              : {
                  model: setGenerate(
                    model,
                    GenerateState.Adding({ candidates, failedAnswers }),
                  ),
                  commands: [SaveGenerated({ classifier, candidates })],
                },
        }),
    },
    () => ({ model }),
  )

const completeSaveGenerated = (
  model: Model,
  tests: ReadonlyArray<TestCase>,
): UpdateReturn =>
  closeGenerateDialog(
    setGenerate(
      modifyTests(model, current =>
        Array.reduce(tests, current, (all, test) => upsertTest(all, test)),
      ),
      GenerateState.Idle(),
    ),
  )

const failSaveGenerated = (model: Model, reason: string): Model =>
  GenerateState.matchOrElse<Model>(
    model.generate,
    {
      Adding: ({ candidates, failedAnswers }) =>
        setGenerate(
          model,
          GenerateState.Reviewing({
            candidates,
            failedAnswers,
            maybeFailure: Option.some(reason),
          }),
        ),
    },
    () => model,
  )

export const update = (model: Model, message: Message): UpdateReturn =>
  Message.match<UpdateReturn>(message, {
    CompletedLoadTests: ({ tests }) => ({
      model: modifyFields(model, { loaded: () => Loaded.Loaded({ tests }) }),
    }),

    FailedLoadTests: ({ reason }) => ({
      model: modifyFields(model, { loaded: () => Loaded.Failed({ reason }) }),
    }),

    ClickedRetryLoad: () => retryLoad(model),

    CompletedLoadSettings: ({ business, maybeGeneratorModelId }) => ({
      model: modifyFields(model, {
        business: () => business,
        maybeGeneratorModelId: () => maybeGeneratorModelId,
      }),
    }),

    ClickedAddTest: () => clickAddTest(model),

    GotAddDialogMessage: ({ message: dialogMessage }) =>
      foldAddDialog(model, dialogMessage),

    SelectedAddClassifier: ({ id }) => ({
      model: selectAddClassifier(model, id),
    }),

    UpdatedDraftText: ({ value }) => ({
      model: editDraft(model, draft =>
        modifyFields(draft, { text: () => value }),
      ),
    }),

    UpdatedDraftContext: ({ value }) => ({
      model: editDraft(model, draft =>
        modifyFields(draft, { context: () => value }),
      ),
    }),

    ToggledContext: ({ isOpen }) => ({
      model: modifyFields(model, { isContextOpen: () => isOpen }),
    }),

    SelectedExpected: ({ key }) => ({ model: selectExpected(model, key) }),

    ClickedSaveTest: () => saveTest(model),

    CompletedSaveTest: ({ test }) => completeSaveTest(model, test),

    FailedSaveTest: ({ reason }) => ({
      model: modifyFields(model, { add: () => AddState.Failed({ reason }) }),
    }),

    ClickedDelete: ({ id }) => deleteTest(model, id),

    CompletedDeleteTest: ({ id }) => ({
      model: modifyFields(
        modifyTests(model, tests =>
          Array.filter(tests, test => test.id !== id),
        ),
        { deleting: deleting => withoutId(deleting, id) },
      ),
    }),

    FailedDeleteTest: ({ id, reason }) => ({
      model: modifyFields(model, {
        deleting: deleting => withoutId(deleting, id),
        maybeDeleteFailure: () => Option.some(reason),
      }),
    }),

    ClickedRunTests: () => runTests(model),

    ClickedStopRun: () => stopRun(model),

    CompletedRunTest: ({ attempt, test }) =>
      receiveRunTest(model, attempt, test),

    FailedRunTest: ({ attempt, failure }) => ({
      model:
        attempt === model.runAttempt && isRunning(model)
          ? modifyFields(model, { run: () => RunState.Failed({ failure }) })
          : model,
    }),

    ClickedGenerate: () => clickGenerate(model),

    GotGenerateDialogMessage: ({ message: dialogMessage }) =>
      foldGenerateDialog(model, dialogMessage),

    CompletedCheckLanguageModels: ({ downloaded }) => ({
      model: modifyFields(model, {
        languageModels: () => LanguageModels.Checked({ downloaded }),
      }),
    }),

    SelectedGenerateClassifier: ({ id }) => ({
      model: selectGenerateClassifier(model, id),
    }),

    UpdatedBusiness: ({ value }) => ({
      model: modifyFields(model, { business: () => value }),
    }),

    ToggledOptions: ({ isOpen }) => ({
      model: modifyFields(model, { isOptionsOpen: () => isOpen }),
    }),

    SelectedLanguageModel: ({ maybeModelId }) => ({
      model: selectLanguageModel(model, maybeModelId),
    }),

    UpdatedPerAnswer: ({ value }) => ({
      model: modifyFields(model, { perAnswer: () => value }),
    }),

    SelectedLength: ({ length }) => ({
      model: modifyFields(model, { length: () => length }),
    }),

    ClickedStartGenerate: () => startGenerate(model),

    CompletedSaveGeneratorSettings: () => ({ model }),

    CompletedGenerateAnswer: ({ attempt, answer, messages }) =>
      completeAnswer(model, attempt, answer, messages),

    FailedGenerateAnswer: ({ attempt, answer, failure }) =>
      failAnswer(model, attempt, answer, failure),

    ToggledCandidate: ({ index, isKept }) => ({
      model: modifyCandidates(model, candidates =>
        TestGeneration.toggle(candidates, index, isKept),
      ),
    }),

    ClickedSelectAllCandidates: () => ({
      model: modifyCandidates(model, candidates =>
        TestGeneration.setAllKept(candidates, true),
      ),
    }),

    ClickedClearCandidates: () => ({
      model: modifyCandidates(model, candidates =>
        TestGeneration.setAllKept(candidates, false),
      ),
    }),

    ClickedAddGenerated: () => addGenerated(model),

    CompletedSaveGenerated: ({ tests }) => completeSaveGenerated(model, tests),

    FailedSaveGenerated: ({ reason }) => ({
      model: failSaveGenerated(model, reason),
    }),
  })

// VIEW

export type ViewInputs = Readonly<{ engine: EngineState }>

type Content = ReadonlyArray<Html | string>

const TESTS_CLASS_NAME = 'flex flex-col gap-4'

const NOTE_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const LINK_CLASS_NAME = 'underline underline-offset-3 hover:text-foreground'

const ACTIONS_CLASS_NAME = 'flex flex-wrap items-center gap-2'

const FORM_CLASS_NAME = 'flex flex-col gap-4'

const MESSAGE_CELL_CLASS_NAME = 'max-w-md min-w-48 whitespace-normal'

const RESULT_CLASS_NAME = 'inline-flex items-center gap-1'

const PERCENT = 100

const percentOf = (probability: number): string =>
  `${Math.round(probability * PERCENT)}%`

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? '' : 's'}`

const note = (children: Content, h: HtmlBuilder<Message>): Html =>
  h.p([h.Class(NOTE_CLASS_NAME)], children)

const progressNote = (
  label: string,
  children: Content,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [h.Class(`${NOTE_CLASS_NAME} flex items-center gap-2`), h.Role('status')],
    [Spinner.view({ size: 'sm', label }, h), ...children],
  )

const isEngineReady = (engine: EngineState): boolean =>
  EngineState.matchOrElse<boolean>(engine, { Ready: () => true }, () => false)

const engineNotice = (engine: EngineState, h: HtmlBuilder<Message>): Html =>
  EngineState.matchOrElse<Html>(
    engine,
    {
      Starting: () => note(['The engine is starting.'], h),
      Failed: () => note(['The engine is not running.'], h),
    },
    () => h.empty,
  )

const modelsLink = (modelId: string, h: HtmlBuilder<Message>): Html =>
  h.a(
    [
      h.Href(settingsModelsRouter({ kind: 'decision' })),
      h.Class(LINK_CLASS_NAME),
    ],
    [`Download ${modelName(modelId)}`],
  )

const failedRunAlert = (failure: RunFailure, h: HtmlBuilder<Message>): Html =>
  RunFailure.match<Html>(failure, {
    ModelNotDownloaded: ({ modelId }) =>
      Alert.view(
        {
          icon: Icon.triangleAlert(''),
          title: [`${modelName(modelId)} is not downloaded`],
          description: [
            'Robotina needs it to run the tests. ',
            modelsLink(modelId, h),
            '.',
          ],
        },
        h,
      ),
    EngineUnavailable: () =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The engine is not running'],
        },
        h,
      ),
    Other: ({ reason }) =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The tests could not run'],
          description: [reason],
        },
        h,
      ),
  })

const runAlert = (model: Model, h: HtmlBuilder<Message>): Html =>
  RunState.matchOrElse<Html>(
    model.run,
    { Failed: ({ failure }) => failedRunAlert(failure, h) },
    () => h.empty,
  )

const deleteFailureAlert = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(model.maybeDeleteFailure, {
    onNone: () => h.empty,
    onSome: reason =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The test could not be deleted'],
          description: [reason],
        },
        h,
      ),
  })

// THE FILTER

const filterLink = (
  href: string,
  isCurrent: boolean,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Attribute<Message>> => [
  h.Href(href),
  h.Class(
    Button.className({
      variant: isCurrent ? 'secondary' : 'ghost',
      size: 'sm',
    }),
  ),
  ...(isCurrent ? [h.AriaCurrent('page')] : []),
]

const filterLinks = (model: Model, h: HtmlBuilder<Message>): Html => {
  const maybeCurrent = shownFilter(model)

  return h.nav(
    [
      h.AriaLabel('Show the tests of'),
      h.Class('flex flex-wrap items-center gap-1'),
    ],
    [
      h.keyed('a')(
        'all-classifiers',
        filterLink(classifierTestsHref(), Option.isNone(maybeCurrent), h),
        ['All'],
      ),
      ...Array.map(Array.sort(model.classifiers, byName), classifier =>
        h.keyed('a')(
          classifier.id,
          filterLink(
            classifierTestsHref(Option.some(classifier.id)),
            Option.exists(
              maybeCurrent,
              current => current.id === classifier.id,
            ),
            h,
          ),
          [Tint.dot(classifier.hue, h), classifier.name],
        ),
      ),
    ],
  )
}

const maybeFilterLinks = (model: Model, h: HtmlBuilder<Message>): Html =>
  Array.length(model.classifiers) > 1 ? filterLinks(model, h) : h.empty

// THE ACTIONS

const canRun = (
  model: Model,
  rows: ReadonlyArray<Row>,
  inputs: ViewInputs,
): boolean =>
  Array.isReadonlyArrayNonEmpty(rows) &&
  !isRunning(model) &&
  !isSaving(model) &&
  Array.isReadonlyArrayEmpty(model.deleting) &&
  isEngineReady(inputs.engine)

const runContent = (
  model: Model,
  rows: ReadonlyArray<Row>,
  h: HtmlBuilder<Message>,
): Content =>
  RunState.matchOrElse<Content>(
    model.run,
    {
      Running: ({ pending, finished }) => [
        Spinner.view({ size: 'sm', label: 'Running' }, h),
        `Running ${plural(pending.length + finished.length, 'test')}…`,
      ],
    },
    () => [Icon.play(''), `Run ${plural(rows.length, 'test')}`],
  )

const runButton = (
  model: Model,
  rows: ReadonlyArray<Row>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const isDisabled = !canRun(model, rows, inputs)

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedRunTests() }),
      children: runContent(model, rows, h),
    },
    h,
  )
}

const addTestButton = (h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      variant: 'outline',
      onClick: Message.ClickedAddTest(),
      children: [Icon.plus(''), 'Add a test'],
    },
    h,
  )

const generateButton = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html => {
  const isDisabled = !isEngineReady(inputs.engine) || isRunning(model)

  return Button.view(
    {
      variant: 'outline',
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedGenerate() }),
      children: [Icon.sparkles(''), 'Generate with AI'],
    },
    h,
  )
}

/** How the shown tests stand; during a run, only the ones it has answered count, so the line grows with the table. */
const summaryOf = (model: Model, rows: ReadonlyArray<Row>): string =>
  Option.match(maybeRunningState(model), {
    onNone: () =>
      ClassifierTest.describeSummary(
        ClassifierTest.summarize(
          Array.map(rows, ({ test }) => test),
          model.classifiers,
        ),
      ),
    onSome: ({ finished }) => {
      const { passed, total } = ClassifierTest.summarize(
        Array.filter(
          Array.map(rows, ({ test }) => test),
          ({ id }) => Array.contains(finished, id),
        ),
        model.classifiers,
      )

      return total === 0
        ? 'Getting started…'
        : `${passed} of ${total} pass so far`
    },
  })

const RUN_PROGRESS_ID = 'classifier-tests-progress'

/** The run under way: how far it got, and the way to stop it. */
const runProgress = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(maybeRunningState(model), {
    onNone: () => h.empty,
    onSome: ({ pending, finished }) =>
      h.div(
        [h.Class('flex flex-col gap-1')],
        [
          h.div(
            [h.Class('flex items-end gap-3')],
            [
              Progress.view(
                {
                  id: RUN_PROGRESS_ID,
                  value: finished.length,
                  max: finished.length + pending.length,
                  label: ['Running the tests'],
                  valueLabel: [
                    `${finished.length} of ${finished.length + pending.length}`,
                  ],
                  className: 'flex-1',
                },
                h,
              ),
              Button.view(
                {
                  variant: 'outline',
                  size: 'sm',
                  onClick: Message.ClickedStopRun(),
                  children: [Icon.circleX(''), 'Stop'],
                },
                h,
              ),
            ],
          ),
          note(
            ['Leaving this page stops the run. Finished results are kept.'],
            h,
          ),
        ],
      ),
  })

const toolbar = (
  model: Model,
  rows: ReadonlyArray<Row>,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-wrap items-center justify-between gap-3')],
    [
      h.p([h.Class(Typography.muted)], [summaryOf(model, rows)]),
      h.div(
        [h.Class(ACTIONS_CLASS_NAME)],
        [
          addTestButton(h),
          generateButton(model, inputs, h),
          runButton(model, rows, inputs, h),
        ],
      ),
    ],
  )

// THE ADD DIALOG VIEW

const classifierOptions = (
  model: Model,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  Array.map(Array.sort(model.classifiers, byName), classifier =>
    Select.option({ value: classifier.id, children: [classifier.name] }, h),
  )

const addClassifierSelect = (model: Model, h: HtmlBuilder<Message>): Html =>
  Select.view(
    {
      id: 'classifier-test-classifier',
      value: model.draft.classifierId,
      onChange: id => Message.SelectedAddClassifier({ id }),
      label: ['Classifier'],
      children: classifierOptions(model, h),
    },
    h,
  )

const expectedSelect = (model: Model, h: HtmlBuilder<Message>): Html =>
  Select.view(
    {
      id: 'classifier-test-expected',
      value: model.draft.targetKey,
      onChange: key => Message.SelectedExpected({ key }),
      label: ['Should answer'],
      children: Option.match(
        findById(model.classifiers, model.draft.classifierId),
        {
          onNone: () => Array.empty<Html>(),
          onSome: classifier =>
            Array.map(targetsOf(classifier), target =>
              Select.option(
                { value: targetKey(target), children: [targetLabel(target)] },
                h,
              ),
            ),
        },
      ),
    },
    h,
  )

const contextDisclosure = (model: Model, h: HtmlBuilder<Message>): Html =>
  Disclosure.accordion(
    {
      children: [
        Disclosure.view(
          {
            id: 'classifier-test-context',
            isOpen: model.isContextOpen,
            onToggle: isOpen => Message.ToggledContext({ isOpen }),
            label: ['Earlier messages'],
            children: [
              Textarea.view(
                {
                  id: 'classifier-test-context-text',
                  value: model.draft.context,
                  onInput: value => Message.UpdatedDraftContext({ value }),
                  rows: 3,
                  label: ['Earlier messages, one per line'],
                  className: '[&>label]:sr-only',
                  description: [
                    'One per line, as ',
                    h.em([], ['Lucía: got it, thanks']),
                    '; ',
                    h.em([], ['You:']),
                    ' for your side.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const addFailure = (model: Model, h: HtmlBuilder<Message>): Html =>
  AddState.matchOrElse<Html>(
    model.add,
    {
      Failed: ({ reason }) =>
        Alert.view(
          {
            variant: 'destructive',
            icon: Icon.triangleAlert(''),
            title: ['The test could not be saved'],
            description: [reason],
          },
          h,
        ),
    },
    () => h.empty,
  )

const addForm = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(FORM_CLASS_NAME)],
    [
      addClassifierSelect(model, h),
      Textarea.view(
        {
          id: 'classifier-test-text',
          value: model.draft.text,
          onInput: value => Message.UpdatedDraftText({ value }),
          rows: 3,
          placeholder: 'Hola, ¿tienen turno para mañana?',
          label: ['Message'],
        },
        h,
      ),
      contextDisclosure(model, h),
      expectedSelect(model, h),
      addFailure(model, h),
      saveTestReason(model, h),
    ],
  )

const saveTestButton = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isSavingNow = isSaving(model)
  const isDisabled = isSavingNow || !ClassifierTest.hasText(model.draft.text)

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedSaveTest() }),
      children: isSavingNow
        ? [Spinner.view({ size: 'sm', label: 'Adding' }, h), 'Add test']
        : [Icon.plus(''), 'Add test'],
    },
    h,
  )
}

const saveTestReason = (model: Model, h: HtmlBuilder<Message>): Html =>
  ClassifierTest.hasText(model.draft.text)
    ? h.empty
    : note(['Write the message to add the test.'], h)

const addDialog = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.addDialog.id,
    model: model.addDialog,
    view: Dialog.view,
    viewInputs: {
      hasDescription: true,
      className: 'sm:max-w-lg',
      toContent: ({ title, description, initialFocus, closeButton }) => [
        Dialog.header(
          {
            children: [
              Dialog.title({ attributes: title, children: ['Add a test'] }, h),
              Dialog.description(
                {
                  attributes: description,
                  children: [
                    'A message and the answer the classifier should give for it.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        addForm(model, h),
        Dialog.footer(
          {
            children: [
              Dialog.closeButton(
                {
                  attributes: [...closeButton, ...initialFocus],
                  children: ['Cancel'],
                },
                h,
              ),
              saveTestButton(model, h),
            ],
          },
          h,
        ),
      ],
    },
    toParentMessage: message => Message.GotAddDialogMessage({ message }),
  })

// THE GENERATE DIALOG VIEW

const PER_ANSWER_ID = 'classifier-generate-per-answer'

const CANDIDATE_LIST_CLASS_NAME =
  'flex max-h-[50vh] flex-col gap-3 overflow-y-auto pr-1'

const generateClassifierSelect = (
  model: Model,
  h: HtmlBuilder<Message>,
): Html =>
  Select.view(
    {
      id: 'classifier-generate-classifier',
      value: model.generateClassifierId,
      onChange: id => Message.SelectedGenerateClassifier({ id }),
      label: ['Classifier'],
      children: classifierOptions(model, h),
    },
    h,
  )

const businessField = (model: Model, h: HtmlBuilder<Message>): Html =>
  Textarea.view(
    {
      id: 'classifier-generate-business',
      value: model.business,
      onInput: value => Message.UpdatedBusiness({ value }),
      rows: 2,
      placeholder: 'A dental clinic in Buenos Aires; patients write in Spanish',
      label: ['About your business (optional)'],
      description: [
        'Robotina already knows your question and its answers. Add this only if you want the examples to sound like your customers, for example a dental clinic whose patients write in Spanish.',
      ],
    },
    h,
  )

const languageModelsLink = (text: string, h: HtmlBuilder<Message>): Html =>
  h.a(
    [
      h.Href(settingsModelsRouter({ kind: 'language' })),
      h.Class(LINK_CLASS_NAME),
    ],
    [text],
  )

const maybeModelOf = (value: string): Option.Option<string> =>
  Option.liftPredicate(value, chosen => chosen !== '')

const bestDownloadedName = (downloaded: ReadonlyArray<string>): string =>
  Option.match(TestGeneration.resolveGenerator(Option.none(), downloaded), {
    onNone: () => '',
    onSome: modelName,
  })

const languageModelSelect = (
  model: Model,
  downloaded: ReadonlyArray<string>,
  h: HtmlBuilder<Message>,
): Html =>
  Select.view(
    {
      id: 'classifier-generate-language-model',
      value: Option.getOrElse(
        Option.filter(model.maybeGeneratorModelId, chosen =>
          Array.contains(downloaded, chosen),
        ),
        () => '',
      ),
      onChange: value =>
        Message.SelectedLanguageModel({ maybeModelId: maybeModelOf(value) }),
      label: ['Language model'],
      description: [languageModelsLink('Get more language models', h), '.'],
      children: [
        Select.option(
          {
            value: '',
            children: [`Automatic (${bestDownloadedName(downloaded)})`],
          },
          h,
        ),
        ...Array.map(downloaded, modelId =>
          Select.option({ value: modelId, children: [modelName(modelId)] }, h),
        ),
      ],
    },
    h,
  )

const perAnswerProblem = (model: Model): Input.Slot | undefined =>
  Option.isSome(TestGeneration.parsePerAnswer(model.perAnswer))
    ? undefined
    : [
        `Examples per answer must be a whole number from ${TestGeneration.MIN_PER_ANSWER} to ${TestGeneration.MAX_PER_ANSWER}.`,
      ]

const perAnswerInput = (model: Model, h: HtmlBuilder<Message>): Html =>
  Input.view(
    {
      id: PER_ANSWER_ID,
      type: 'number',
      value: model.perAnswer,
      onInput: value => Message.UpdatedPerAnswer({ value }),
      label: ['Examples per answer'],
      description: ['How many messages the AI writes for each answer.'],
      ...(perAnswerProblem(model) === undefined
        ? {}
        : { error: perAnswerProblem(model) }),
      className: 'max-w-48',
      inputAttributes: [
        h.Min(globalThis.String(TestGeneration.MIN_PER_ANSWER)),
        h.Max(globalThis.String(TestGeneration.MAX_PER_ANSWER)),
        h.Step('1'),
      ],
    },
    h,
  )

const lengthSelect = (model: Model, h: HtmlBuilder<Message>): Html =>
  Select.view(
    {
      id: 'classifier-generate-length',
      value: model.length,
      onChange: value =>
        Message.SelectedLength({
          length: Option.getOrElse(
            TestGeneration.parseLength(value),
            () => model.length,
          ),
        }),
      label: ['Message length'],
      description: ['How much each example says.'],
      children: Array.map(TestGeneration.LENGTHS, length =>
        Select.option(
          { value: length, children: [TestGeneration.lengthLabel(length)] },
          h,
        ),
      ),
    },
    h,
  )

const optionsLabel = (
  model: Model,
  downloaded: ReadonlyArray<string>,
): string => {
  const modelLabel = Option.match(resolvedGenerator(model), {
    onNone: () => bestDownloadedName(downloaded),
    onSome: modelName,
  })
  const countLabel = Option.match(
    TestGeneration.parsePerAnswer(model.perAnswer),
    {
      onNone: () => '?',
      onSome: globalThis.String,
    },
  )

  return `Options: ${modelLabel}, ${countLabel} per answer, ${TestGeneration.lengthLabel(model.length).toLowerCase()}`
}

const optionsDisclosure = (
  model: Model,
  downloaded: ReadonlyArray<string>,
  h: HtmlBuilder<Message>,
): Html =>
  Disclosure.accordion(
    {
      children: [
        Disclosure.view(
          {
            id: 'classifier-generate-options',
            isOpen: model.isOptionsOpen,
            onToggle: isOpen => Message.ToggledOptions({ isOpen }),
            label: [optionsLabel(model, downloaded)],
            children: [
              h.div(
                [h.Class(FORM_CLASS_NAME)],
                [
                  languageModelSelect(model, downloaded, h),
                  perAnswerInput(model, h),
                  lengthSelect(model, h),
                  businessField(model, h),
                ],
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const closedOptionsProblem = (model: Model, h: HtmlBuilder<Message>): Html =>
  Option.match(Option.fromNullishOr(perAnswerProblem(model)), {
    onNone: () => h.empty,
    onSome: problem =>
      h.p([h.Class('text-xs/relaxed text-destructive')], problem),
  })

const languageModelRequired = (h: HtmlBuilder<Message>): Html =>
  Alert.view(
    {
      icon: Icon.triangleAlert(''),
      title: ['A language model is needed'],
      description: [
        'The AI that writes the examples is a language model that runs in this browser, and none is downloaded yet. ',
        languageModelsLink('Download one', h),
        '.',
      ],
    },
    h,
  )

const languageModelSetup = (model: Model, h: HtmlBuilder<Message>): Html =>
  LanguageModels.match<Html>(model.languageModels, {
    Checking: () =>
      progressNote('Checking', ['Looking for a language model…'], h),
    Checked: ({ downloaded }) =>
      Array.match(downloaded, {
        onEmpty: () => languageModelRequired(h),
        onNonEmpty: nonEmpty =>
          h.div(
            [h.Class('flex flex-col gap-2')],
            [
              optionsDisclosure(model, nonEmpty, h),
              model.isOptionsOpen ? h.empty : closedOptionsProblem(model, h),
            ],
          ),
      }),
  })

const setupForm = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(FORM_CLASS_NAME)],
    [generateClassifierSelect(model, h), languageModelSetup(model, h)],
  )

const generateFailureAlert = (
  failure: GenerateFailure,
  h: HtmlBuilder<Message>,
): Html =>
  GenerateFailure.match<Html>(failure, {
    EngineUnavailable: () =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The engine is not running'],
        },
        h,
      ),
    Other: ({ reason }) =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The examples could not be written'],
          description: [
            h.p(
              [],
              [
                'The AI’s reply came back incomplete. Try again, or ask for fewer examples, shorter messages or another model.',
              ],
            ),
            String.isEmpty(reason)
              ? h.empty
              : h.p([h.Class('mt-1 text-xs text-muted-foreground')], [reason]),
          ],
        },
        h,
      ),
  })

const addGeneratedFailure = (
  maybeFailure: Option.Option<string>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeFailure, {
    onNone: () => h.empty,
    onSome: reason =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['The tests could not be saved'],
          description: [reason],
        },
        h,
      ),
  })

const candidateRow = (
  candidate: Candidate,
  isDisabled: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('li')(
    globalThis.String(candidate.index),
    [],
    [
      Checkbox.view(
        {
          id: `classifier-generate-candidate-${candidate.index}`,
          isChecked: candidate.isKept,
          isDisabled,
          onToggle: isKept =>
            Message.ToggledCandidate({ index: candidate.index, isKept }),
          label: [candidate.text],
          description: [`Should answer: ${targetLabel(candidate.expected)}`],
        },
        h,
      ),
    ],
  )

const selectionButton = (
  label: string,
  onClick: Message,
  isDisabled: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Button.view(
    {
      variant: 'ghost',
      size: 'xs',
      isDisabled,
      ...(isDisabled ? {} : { onClick }),
      children: [label],
    },
    h,
  )

const candidateList = (
  candidates: ReadonlyArray<Candidate>,
  isDisabled: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(candidates, {
    onEmpty: () =>
      note(
        [
          'The AI did not write anything usable this time. Try again, or describe your answers more fully in the classifier.',
        ],
        h,
      ),
    onNonEmpty: nonEmpty =>
      h.div(
        [h.Class('flex flex-col gap-3')],
        [
          h.div(
            [h.Class('flex flex-wrap items-center justify-between gap-2')],
            [
              note(['Keep the ones that read right.'], h),
              h.div(
                [h.Class('flex items-center gap-1')],
                [
                  selectionButton(
                    'Select all',
                    Message.ClickedSelectAllCandidates(),
                    isDisabled,
                    h,
                  ),
                  selectionButton(
                    'Clear',
                    Message.ClickedClearCandidates(),
                    isDisabled,
                    h,
                  ),
                ],
              ),
            ],
          ),
          h.ul(
            [h.Class(CANDIDATE_LIST_CLASS_NAME)],
            Array.map(nonEmpty, candidate =>
              candidateRow(candidate, isDisabled, h),
            ),
          ),
          Array.isReadonlyArrayEmpty(TestGeneration.keptOf(nonEmpty))
            ? note(['Keep at least one example to add it as a test.'], h)
            : h.empty,
        ],
      ),
  })

const failedAnswersNote = (
  failedAnswers: ReadonlyArray<string>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(failedAnswers, {
    onEmpty: () => h.empty,
    onNonEmpty: nonEmpty =>
      note([`Could not write examples for: ${nonEmpty.join(', ')}.`], h),
  })

const reviewBody = (
  candidates: ReadonlyArray<Candidate>,
  failedAnswers: ReadonlyArray<string>,
  maybeFailure: Option.Option<string>,
  isDisabled: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex flex-col gap-3')],
    [
      addGeneratedFailure(maybeFailure, h),
      failedAnswersNote(failedAnswers, h),
      candidateList(candidates, isDisabled, h),
    ],
  )

const writingBody = (generating: Generating, h: HtmlBuilder<Message>): Html => {
  const done = generating.total - generating.pending.length
  const current = Option.getOrElse(Array.head(generating.pending), () => '')

  return h.div(
    [h.Class('flex flex-col gap-2')],
    [
      Progress.view(
        {
          id: 'classifier-generate-progress',
          value: done,
          max: generating.total,
          label: [`Writing examples for "${current}"`],
          valueLabel: [
            `${Math.min(done + 1, generating.total)} of ${generating.total}`,
          ],
        },
        h,
      ),
      note(['This can take a minute.'], h),
    ],
  )
}

const generateBody = (model: Model, h: HtmlBuilder<Message>): Html =>
  GenerateState.match<Html>(model.generate, {
    Idle: () => setupForm(model, h),
    Generating: generating => writingBody(generating, h),
    Reviewing: ({ candidates, failedAnswers, maybeFailure }) =>
      reviewBody(candidates, failedAnswers, maybeFailure, false, h),
    Adding: ({ candidates, failedAnswers }) =>
      reviewBody(candidates, failedAnswers, Option.none(), true, h),
    Failed: ({ failure }) =>
      h.div(
        [h.Class(FORM_CLASS_NAME)],
        [generateFailureAlert(failure, h), setupForm(model, h)],
      ),
  })

const startGenerateButton = (model: Model, h: HtmlBuilder<Message>): Html => {
  const isDisabled = !canStartGenerate(model)

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedStartGenerate() }),
      children: [Icon.sparkles(''), 'Generate'],
    },
    h,
  )
}

const addGeneratedButton = (
  candidates: ReadonlyArray<Candidate>,
  isAdding: boolean,
  h: HtmlBuilder<Message>,
): Html => {
  const kept = TestGeneration.keptOf(candidates).length
  const isDisabled = isAdding || kept === 0

  return Button.view(
    {
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedAddGenerated() }),
      children: [
        isAdding
          ? Spinner.view({ size: 'sm', label: 'Adding' }, h)
          : Icon.plus(''),
        `Add ${plural(kept, 'test')}`,
      ],
    },
    h,
  )
}

const tryAgainButton = (
  variant: 'default' | 'outline',
  isDisabled: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  Button.view(
    {
      variant,
      isDisabled,
      ...(isDisabled ? {} : { onClick: Message.ClickedStartGenerate() }),
      children: [Icon.refreshCw(''), 'Try again'],
    },
    h,
  )

const generateActions = (
  model: Model,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  GenerateState.match<ReadonlyArray<Html>>(model.generate, {
    Idle: () => [startGenerateButton(model, h)],
    Generating: () => [],
    Reviewing: ({ candidates }) =>
      Array.match(candidates, {
        onEmpty: () => [tryAgainButton('default', !canStartGenerate(model), h)],
        onNonEmpty: () => [
          tryAgainButton('outline', !canStartGenerate(model), h),
          addGeneratedButton(candidates, false, h),
        ],
      }),
    Adding: ({ candidates }) => [
      tryAgainButton('outline', true, h),
      addGeneratedButton(candidates, true, h),
    ],
    Failed: () => [tryAgainButton('default', !canStartGenerate(model), h)],
  })

const generateDialog = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.submodel({
    slotId: model.generateDialog.id,
    model: model.generateDialog,
    view: Dialog.view,
    viewInputs: {
      hasDescription: true,
      className: 'sm:max-w-lg',
      toContent: ({ title, description, initialFocus, closeButton }) => [
        Dialog.header(
          {
            children: [
              Dialog.title(
                { attributes: title, children: ['Generate with AI'] },
                h,
              ),
              Dialog.description(
                {
                  attributes: description,
                  children: [
                    'A language model in this browser writes example messages. You choose which ones become tests.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        generateBody(model, h),
        Dialog.footer(
          {
            children: [
              Dialog.closeButton(
                {
                  attributes: [...closeButton, ...initialFocus],
                  children: ['Cancel'],
                },
                h,
              ),
              ...generateActions(model, h),
            ],
          },
          h,
        ),
      ],
    },
    toParentMessage: message => Message.GotGenerateDialogMessage({ message }),
  })

// THE TABLE

const loadingCases = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [
      h.Class('flex flex-col gap-2'),
      h.Role('status'),
      h.AriaLabel('Loading the tests'),
      h.AriaBusy(true),
    ],
    Array.makeBy(3, index =>
      h.keyed('div')(
        `skeleton-${index}`,
        [],
        [Skeleton.view({ className: 'h-9 w-full' }, h)],
      ),
    ),
  )

const loadFailure = (reason: string, h: HtmlBuilder<Message>): Html =>
  Alert.view(
    {
      variant: 'destructive',
      className: 'has-data-[slot=alert-action]:pr-24',
      icon: Icon.triangleAlert(''),
      title: ['The tests could not be read'],
      description: [reason],
      action: Button.view(
        {
          variant: 'outline',
          size: 'sm',
          onClick: Message.ClickedRetryLoad(),
          children: ['Try again'],
        },
        h,
      ),
    },
    h,
  )

const noClassifiers = (h: HtmlBuilder<Message>): Html =>
  Empty.view(
    {
      className: 'border',
      children: [
        Empty.header(
          {
            children: [
              Empty.media(
                { variant: 'icon', children: [Icon.flaskConical('')] },
                h,
              ),
              Empty.title({ children: ['Define a classifier first'] }, h),
              Empty.description(
                {
                  children: [
                    'A test is a message with the answer a classifier should give. Define a classifier, then come back to try it on examples.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Empty.content(
          {
            children: [
              h.a(
                [
                  h.Href(classifierNewRouter()),
                  h.Class(Button.className({ variant: 'default' })),
                ],
                [Icon.plus(''), 'Define a classifier'],
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const noTestsTitle = (model: Model): string =>
  Option.match(shownFilter(model), {
    onNone: () => 'No tests yet',
    onSome: ({ name }) => `No tests for ${name} yet`,
  })

const noTests = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Empty.view(
    {
      className: 'border',
      children: [
        Empty.header(
          {
            children: [
              Empty.media(
                { variant: 'icon', children: [Icon.flaskConical('')] },
                h,
              ),
              Empty.title({ children: [noTestsTitle(model)] }, h),
              Empty.description(
                {
                  children: [
                    'Add an example message with the answer you expect, or let the AI write some. In a chat, you can also pick a message and choose ',
                    h.em([], ['Use as test example']),
                    '.',
                  ],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Empty.content(
          {
            children: [
              h.div(
                [h.Class(ACTIONS_CLASS_NAME)],
                [addTestButton(h), generateButton(model, inputs, h)],
              ),
              engineNotice(inputs.engine, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  )

const messageCell = (test: TestCase, h: HtmlBuilder<Message>): Html =>
  Table.cell(
    {
      className: MESSAGE_CELL_CLASS_NAME,
      children: [
        h.span(
          [h.Class('flex items-start gap-1.5')],
          [
            ClassifierTest.hasText(test.context)
              ? h.span(
                  [
                    h.Role('img'),
                    h.AriaLabel('With earlier messages'),
                    h.Title('With earlier messages'),
                    h.Class('mt-0.5 text-muted-foreground'),
                  ],
                  [Icon.messageSquare('size-3.5')],
                )
              : h.empty,
            h.span([], [test.text]),
          ],
        ),
      ],
    },
    h,
  )

const classifierCell = (
  classifier: Classifier,
  h: HtmlBuilder<Message>,
): Html =>
  Table.cell(
    {
      children: [
        Badge.view(
          {
            variant: 'tint',
            attributes: Tint.attributes(classifier.hue, h),
            children: [classifier.name],
          },
          h,
        ),
      ],
    },
    h,
  )

const expectedCell = (row: Row, h: HtmlBuilder<Message>): Html =>
  Table.cell(
    {
      children: [
        Badge.view(
          {
            variant: 'tint',
            attributes: Tint.attributes(
              ClassifierColor.answerHue(
                row.classifier,
                targetAnswer(row.test.expected),
              ),
              h,
            ),
            children: [targetLabel(row.test.expected)],
          },
          h,
        ),
      ],
    },
    h,
  )

const notRun = (h: HtmlBuilder<Message>): Html =>
  h.span([h.Class('text-muted-foreground')], ['Not run yet'])

const outcomeView = (
  outcome: ClassifierTest.Outcome,
  h: HtmlBuilder<Message>,
): Html =>
  ClassifierTest.Outcome.match<Html>(outcome, {
    Passed: ({ answer }) =>
      h.span(
        [h.Class(RESULT_CLASS_NAME)],
        [
          Icon.circleCheck('size-3.5 text-primary'),
          h.span([h.Class('sr-only')], ['Passed']),
          h.span([h.Class('tabular-nums')], [percentOf(strengthOf(answer))]),
        ],
      ),
    Failed: ({ answer }) =>
      h.span(
        [h.Class(`${RESULT_CLASS_NAME} text-destructive`)],
        [
          Icon.circleX('size-3.5'),
          h.span(
            [h.Class('tabular-nums')],
            [`Answered ${labelOf(answer)} · ${percentOf(strengthOf(answer))}`],
          ),
        ],
      ),
    Unanswered: () => h.span([h.Class('text-muted-foreground')], ['No answer']),
    Errored: ({ reason }) =>
      h.span([h.Class('whitespace-normal text-destructive')], [reason]),
  })

/** Where a test stands in the run under way; its earlier result does not show while it waits for a new one. */
const runningResult = (
  model: Model,
  row: Row,
  h: HtmlBuilder<Message>,
): Option.Option<Html> =>
  Option.flatMap(maybeRunningState(model), ({ pending }) =>
    Option.contains(Array.head(pending), row.test.id)
      ? Option.some(
          h.span(
            [h.Class(`${RESULT_CLASS_NAME} text-muted-foreground`)],
            [Spinner.view({ size: 'sm', label: 'Answering' }, h), 'Answering…'],
          ),
        )
      : Array.contains(pending, row.test.id)
        ? Option.some(h.span([h.Class('text-muted-foreground')], ['Waiting']))
        : Option.none(),
  )

const resultCell = (model: Model, row: Row, h: HtmlBuilder<Message>): Html =>
  Table.cell(
    {
      children: [
        Option.getOrElse(runningResult(model, row, h), () =>
          Option.match(
            ClassifierTest.currentOutcome(row.test, row.classifier),
            {
              onNone: () => notRun(h),
              onSome: outcome => outcomeView(outcome, h),
            },
          ),
        ),
      ],
    },
    h,
  )

const deleteButton = (
  model: Model,
  test: TestCase,
  h: HtmlBuilder<Message>,
): Html => {
  const isDeleting = Array.contains(model.deleting, test.id)
  const isDisabled = isDeleting || isRunning(model)

  return Button.view(
    {
      variant: 'ghost',
      size: 'icon-sm',
      isDisabled,
      ...(isDisabled
        ? {}
        : { onClick: Message.ClickedDelete({ id: test.id }) }),
      attributes: [h.AriaLabel('Delete test'), h.Title('Delete test')],
      children: [
        isDeleting
          ? Spinner.view({ size: 'sm', label: 'Deleting' }, h)
          : Icon.trash(''),
      ],
    },
    h,
  )
}

const caseRow = (
  model: Model,
  isFiltered: boolean,
  row: Row,
  h: HtmlBuilder<Message>,
): Html =>
  Table.row(
    {
      key: row.test.id,
      children: [
        messageCell(row.test, h),
        ...(isFiltered ? [] : [classifierCell(row.classifier, h)]),
        expectedCell(row, h),
        resultCell(model, row, h),
        Table.cell(
          {
            className: 'w-px text-right',
            children: [deleteButton(model, row.test, h)],
          },
          h,
        ),
      ],
    },
    h,
  )

const headCell = (label: string, h: HtmlBuilder<Message>): Html =>
  Table.head({ children: [label] }, h)

const casesTable = (
  model: Model,
  rows: ReadonlyArray<Row>,
  h: HtmlBuilder<Message>,
): Html => {
  const isFiltered = Option.isSome(shownFilter(model))

  return Table.view(
    {
      head: [
        Table.row(
          {
            children: [
              headCell('Message', h),
              ...(isFiltered ? [] : [headCell('Classifier', h)]),
              headCell('Should answer', h),
              headCell('Result', h),
              Table.head(
                { children: [h.span([h.Class('sr-only')], ['Actions'])] },
                h,
              ),
            ],
          },
          h,
        ),
      ],
      body: Array.map(rows, row => caseRow(model, isFiltered, row, h)),
      containerClassName: 'rounded-lg border',
    },
    h,
  )
}

const casesSection = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Loaded.match<Html>(model.loaded, {
    Loading: () => loadingCases(h),
    Failed: ({ reason }) => loadFailure(reason, h),
    Loaded: () => {
      const rows = shownRows(model)

      return Array.match(rows, {
        onEmpty: () => noTests(model, inputs, h),
        onNonEmpty: nonEmpty =>
          h.div(
            [h.Class('flex flex-col gap-3')],
            [
              toolbar(model, nonEmpty, inputs, h),
              runProgress(model, h),
              engineNotice(inputs.engine, h),
              runAlert(model, h),
              deleteFailureAlert(model, h),
              casesTable(model, nonEmpty, h),
            ],
          ),
      })
    },
  })

// TESTS

const header = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-1')],
    [
      h.h2([h.Class(Typography.large)], ['Run tests']),
      h.p(
        [h.Class(Typography.muted)],
        [
          'Examples with the answer you expect. Run them to see if your classifiers still get them right.',
        ],
      ),
    ],
  )

const content = (
  model: Model,
  inputs: ViewInputs,
  h: HtmlBuilder<Message>,
): Html =>
  Array.match(model.classifiers, {
    onEmpty: () => noClassifiers(h),
    onNonEmpty: () =>
      h.div(
        [h.Class(TESTS_CLASS_NAME)],
        [maybeFilterLinks(model, h), casesSection(model, inputs, h)],
      ),
  })

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, inputs, h) =>
    h.div(
      [h.Class(TESTS_CLASS_NAME)],
      [
        header(h),
        content(model, inputs, h),
        addDialog(model, h),
        generateDialog(model, h),
      ],
    ),
)
