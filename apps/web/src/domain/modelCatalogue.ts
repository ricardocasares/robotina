import { Array, Match, Option, Schema } from 'effect'

import type { Protocol } from '@robotina/ai-transformers'

/**
 * The models Robotina offers for download, by kind. The catalogue is static
 * data: the Hugging Face repository id is the identity everywhere (the cache,
 * the progress events, the routes), and `toSpec` turns an entry into what the
 * engine loads. Sizes are the documented download of the pinned dtype; the
 * cache reports the exact figure once the files are on disk.
 *
 * Every entry pins `q4f16`, the quantisation the provider's browser tests
 * load: it needs a WebGPU adapter with `shader-f16`. Choosing a dtype from the
 * runtime is a later step (see `DESIGN.md`).
 */

// KIND

/** Which tab of the Models page an entry belongs to, and which engine task loads it. */
export const ModelKind = Schema.Literals(['language', 'decision'])
export type ModelKind = typeof ModelKind.Type

export const MODEL_KINDS: ReadonlyArray<ModelKind> = ModelKind.literals

export const DEFAULT_KIND: ModelKind = 'language'

export const kindLabel = (kind: ModelKind): string =>
  Match.value(kind).pipe(
    Match.when('language', () => 'Language models'),
    Match.when('decision', () => 'Decision models'),
    Match.exhaustive,
  )

export const kindDescription = (kind: ModelKind): string =>
  Match.value(kind).pipe(
    Match.when(
      'language',
      () =>
        'Chat, draft replies and call tools. A model answers in your browser once its files are downloaded.',
    ),
    Match.when(
      'decision',
      () =>
        'Classify, rate and judge in one pass, without generating text. Small and fast; best for routing and triage.',
    ),
    Match.exhaustive,
  )

export const kindTask = (kind: ModelKind): Protocol.Task =>
  Match.value(kind).pipe(
    Match.withReturnType<Protocol.Task>(),
    Match.when('language', () => 'text-generation'),
    Match.when('decision', () => 'decision'),
    Match.exhaustive,
  )

// ENTRY

/** What a model can do, as the row's badges show it. */
export type Capability =
  | 'chat'
  | 'tools'
  | 'thinking'
  | 'vision'
  | 'audio'
  | 'classify'
  | 'rate'
  | 'probability'

export const capabilityLabel = (capability: Capability): string =>
  Match.value(capability).pipe(
    Match.when('chat', () => 'Chat'),
    Match.when('tools', () => 'Tools'),
    Match.when('thinking', () => 'Thinking'),
    Match.when('vision', () => 'Vision'),
    Match.when('audio', () => 'Audio'),
    Match.when('classify', () => 'Classify'),
    Match.when('rate', () => 'Rate'),
    Match.when('probability', () => 'Probability'),
    Match.exhaustive,
  )

export type ModelEntry = Readonly<{
  /** Hugging Face repository id; the identity used by the cache and the progress events. */
  id: string
  name: string
  kind: ModelKind
  publisher: string
  /** Parameter count as the model card states it. */
  parameters: string
  description: string
  /** Approximate bytes the pinned dtype downloads. */
  downloadBytes: number
  dtype: Protocol.Dtype | Readonly<Record<string, Protocol.Dtype>>
  capabilities: ReadonlyArray<Capability>
}>

const MB = 1_000_000
const GB = 1_000_000_000

export const CATALOGUE: ReadonlyArray<ModelEntry> = [
  {
    id: 'HuggingFaceTB/SmolLM2-360M-Instruct',
    name: 'SmolLM2 360M',
    kind: 'language',
    publisher: 'Hugging Face',
    parameters: '360M',
    description:
      'The smallest chat model that follows instructions well. Quick to download and quick to answer.',
    downloadBytes: 273 * MB,
    dtype: 'q4f16',
    capabilities: ['chat', 'tools'],
  },
  {
    id: 'onnx-community/Qwen3-0.6B-ONNX',
    name: 'Qwen3 0.6B',
    kind: 'language',
    publisher: 'Qwen',
    parameters: '0.6B',
    description:
      'Calls tools through its chat template and can think before it answers. The default for drafting replies.',
    downloadBytes: 570 * MB,
    dtype: 'q4f16',
    capabilities: ['chat', 'tools', 'thinking'],
  },
  {
    id: 'HuggingFaceTB/SmolVLM-256M-Instruct',
    name: 'SmolVLM 256M',
    kind: 'language',
    publisher: 'Hugging Face',
    parameters: '256M',
    description:
      'Describes the photos in your chats. A vision model small enough for any laptop.',
    downloadBytes: 160 * MB,
    dtype: {
      embed_tokens: 'fp16',
      vision_encoder: 'q4',
      decoder_model_merged: 'q4',
    },
    capabilities: ['chat', 'vision'],
  },
  {
    id: 'onnx-community/gemma-4-E2B-it-ONNX',
    name: 'Gemma 4 E2B',
    kind: 'language',
    publisher: 'Google',
    parameters: '2B',
    description:
      'Text, images and voice notes in one model, with native tool calling and thinking. Needs a capable GPU.',
    downloadBytes: 3.4 * GB,
    dtype: 'q4f16',
    capabilities: ['chat', 'tools', 'thinking', 'vision', 'audio'],
  },
  {
    id: 'onnx-community/kev-0.6b-ONNX',
    name: 'kev 0.6B',
    kind: 'decision',
    publisher: 'onnx-community',
    parameters: '0.6B',
    description:
      'Scores every option of every question in one forward pass. Small and fast; the default for triage.',
    downloadBytes: 335 * MB,
    dtype: 'q4f16',
    capabilities: ['classify', 'rate', 'probability'],
  },
  {
    id: 'onnx-community/open-jev-deberta-v3-large-ONNX',
    name: 'open-jev',
    kind: 'decision',
    publisher: 'onnx-community',
    parameters: '435M',
    description:
      'A DeBERTa judge with a 512-token window. Most accurate on plain-text states and yes/no questions.',
    downloadBytes: 348 * MB,
    dtype: 'q4f16',
    capabilities: ['classify', 'rate', 'probability'],
  },
  {
    id: 'onnx-community/kev-4b-ONNX',
    name: 'kev 4B',
    kind: 'decision',
    publisher: 'onnx-community',
    parameters: '4B',
    description:
      'The most accurate decision model. Needs a capable GPU and a long first download.',
    downloadBytes: 2.3 * GB,
    dtype: 'q4f16',
    capabilities: ['classify', 'rate', 'probability'],
  },
]

export const ofKind = (kind: ModelKind): ReadonlyArray<ModelEntry> =>
  Array.filter(CATALOGUE, entry => entry.kind === kind)

export const findById = (id: string): Option.Option<ModelEntry> =>
  Array.findFirst(CATALOGUE, entry => entry.id === id)

/** What the engine loads for an entry: the repository, the task of its kind and the pinned dtype. */
export const toSpec = (entry: ModelEntry): Protocol.ModelSpec => ({
  modelId: entry.id,
  task: kindTask(entry.kind),
  dtype: entry.dtype,
})
