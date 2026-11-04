import type {
  DecisionEngineModel,
  DecisionKevRowsModel,
  LanguageModel,
} from './Model'
import type { ColdRun, Device, Measurements } from './Result'
import type { DecisionSuite, LanguageSuite, ReferenceCase } from './Suite'

/**
 * What the command line hands the benchmark page, and how the page runs it:
 * `prepare` downloads the files and reports the device, each `cold` loads the
 * model in a fresh worker and asks once, and `measure` does the rest in one
 * more fresh worker. A download never counts as a load that way, and a load
 * starts from nothing, as it does when the app opens.
 *
 * @module
 */

export type DecisionPlan = Readonly<{
  kind: 'decision'
  model: DecisionEngineModel | DecisionKevRowsModel
  suites: ReadonlyArray<DecisionSuite>
  reference: ReadonlyArray<ReferenceCase>
}>

export type LanguagePlan = Readonly<{
  kind: 'language'
  model: LanguageModel
  suites: ReadonlyArray<LanguageSuite>
}>

export type Plan = DecisionPlan | LanguagePlan

export type Phase = 'prepare' | 'cold' | 'measure'

export type Prepared = Readonly<{ device: Device; downloadBytes: number }>

/** Cold loads per run; the report takes their median. */
export const COLD_RUNS = 3

/** What a worker sends back for a phase. */
export type WorkerMessage =
  | Readonly<{ _tag: 'Log'; text: string }>
  | Readonly<{ _tag: 'Prepared'; value: Prepared }>
  | Readonly<{ _tag: 'Cold'; value: ColdRun }>
  | Readonly<{ _tag: 'Measured'; value: Measured }>
  | Readonly<{ _tag: 'Failed'; detail: string }>

/** The measurements a `measure` phase takes itself; the page adds the rest. */
export type Measured =
  | Omit<Extract<Measurements, { kind: 'decision' }>, 'cold' | 'downloadBytes'>
  | Omit<Extract<Measurements, { kind: 'language' }>, 'cold' | 'downloadBytes'>

/** What the page gives back to the command line. */
export type PageResult = Readonly<{
  device: Device
  browser: string
  measurements: Measurements
}>
