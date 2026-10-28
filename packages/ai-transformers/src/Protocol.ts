import { Schema } from 'effect'
import { Transferable } from 'effect/workers'

import { TransformersError } from './TransformersError'

/**
 * The wire protocol between the `effect/ai` provider modules and the engine
 * that drives Transformers.js. Every value here is plain data described by a
 * `Schema`, so the same requests work in-process and across a worker or
 * service worker (where they travel through `postMessage`). Binary payloads
 * use transferable schemas so a worker transport moves the buffers instead of
 * copying them; callers must therefore hand over buffers they no longer need.
 *
 * @module
 */

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/** Execution backends accepted by Transformers.js. */
export const Device = Schema.Literals([
  'auto',
  'gpu',
  'cpu',
  'wasm',
  'webgpu',
  'webnn',
  'webnn-npu',
  'webnn-gpu',
  'webnn-cpu',
])
export type Device = typeof Device.Type

/** Quantisations accepted by Transformers.js. */
export const Dtype = Schema.Literals([
  'auto',
  'fp32',
  'fp16',
  'q8',
  'int8',
  'uint8',
  'q4',
  'bnb4',
  'q4f16',
  'q2',
  'q2f16',
  'q1',
])
export type Dtype = typeof Dtype.Type

/**
 * What a model is loaded for. `decision` loads a typed-decision scorer (the
 * kev and open-jev families) whose family is read from its configuration.
 */
export const Task = Schema.Literals([
  'text-generation',
  'feature-extraction',
  'decision',
])
export type Task = typeof Task.Type

/**
 * Which loader builds the model. `auto` reads the model configuration: a
 * `vision_config` selects `image-text-to-text`, an `audio_config` alone
 * selects `audio-text-to-text`, anything else is a plain `causal-lm`.
 */
export const Architecture = Schema.Literals([
  'auto',
  'causal-lm',
  'image-text-to-text',
  'audio-text-to-text',
])
export type Architecture = typeof Architecture.Type

/**
 * Identifies one loadable model. Two specs with equal `ModelSpec.key` share
 * one set of sessions in the engine.
 */
export const ModelSpec = Schema.Struct({
  /** Hugging Face repository id (`onnx-community/Qwen3-0.6B-ONNX`) or a local path. */
  modelId: Schema.String,
  task: Task,
  /** Backend; `undefined` takes `TransformersConfig.device`. */
  device: Schema.optionalKey(Device),
  /** Quantisation, overall or per ONNX file; `undefined` takes `TransformersConfig.dtype`. */
  dtype: Schema.optionalKey(
    Schema.Union([Dtype, Schema.Record(Schema.String, Dtype)]),
  ),
  /** Git revision; the library default is `main`. */
  revision: Schema.optionalKey(Schema.String),
  /** Folder inside the repository holding the ONNX files; the library default is `onnx`. */
  subfolder: Schema.optionalKey(Schema.String),
  /** Base name of the ONNX file without dtype suffix or extension. */
  modelFileName: Schema.optionalKey(Schema.String),
  /** External data chunks to load; `undefined` follows the model configuration. */
  useExternalDataFormat: Schema.optionalKey(
    Schema.Union([Schema.Boolean, Schema.Int]),
  ),
  /** Loader override; `undefined` means `auto`. */
  architecture: Schema.optionalKey(Architecture),
})
export type ModelSpec = typeof ModelSpec.Type

/** A stable string identifying the sessions a spec resolves to. */
export const modelKey = (spec: ModelSpec): string =>
  JSON.stringify([
    spec.modelId,
    spec.task,
    spec.device ?? null,
    spec.dtype ?? null,
    spec.revision ?? null,
    spec.subfolder ?? null,
    spec.modelFileName ?? null,
    spec.useExternalDataFormat ?? null,
    spec.architecture ?? null,
  ])

/** What the engine learnt about a model once its files were loaded. */
export const ModelInfo = Schema.Struct({
  modelId: Schema.String,
  task: Task,
  /** `model_type` from the model configuration (`qwen3`, `gemma3n`, `bert`). */
  modelType: Schema.String,
  /** Loader that was used; never `auto`. Decision models report their family. */
  architecture: Schema.Literals([
    'causal-lm',
    'image-text-to-text',
    'audio-text-to-text',
    'feature-extraction',
    'kev',
    'open-jev',
  ]),
  /** Input kinds the processor accepts besides text. */
  modalities: Schema.Struct({ image: Schema.Boolean, audio: Schema.Boolean }),
  /** Whether the tokenizer carries a chat template. */
  chatTemplate: Schema.Boolean,
  /** Whether that template renders a `tools` argument (native tool calling). */
  toolsInChatTemplate: Schema.Boolean,
  /** Resolved backend, overall or per ONNX file. */
  device: Schema.Union([
    Schema.String,
    Schema.Record(Schema.String, Schema.String),
  ]),
  /** Resolved quantisation, overall or per ONNX file. */
  dtype: Schema.Union([
    Schema.String,
    Schema.Record(Schema.String, Schema.String),
  ]),
  /** Embedding width; present for feature-extraction models and most decoders. */
  hiddenSize: Schema.optionalKey(Schema.Int),
  /** Longest context the model configuration admits, when it says. */
  contextLength: Schema.optionalKey(Schema.Int),
})
export type ModelInfo = typeof ModelInfo.Type

/** Facts about the runtime the engine executes in. */
export const RuntimeInfo = Schema.Struct({
  /** Transformers.js version. */
  version: Schema.String,
  environment: Schema.Literals([
    'window',
    'worker',
    'service-worker',
    'node',
    'unknown',
  ]),
  /** Whether a WebGPU adapter could be obtained. */
  webgpu: Schema.Boolean,
  /** Whether that adapter supports `shader-f16`. */
  fp16: Schema.Boolean,
  adapter: Schema.optionalKey(
    Schema.Struct({
      vendor: Schema.String,
      architecture: Schema.String,
      description: Schema.String,
    }),
  ),
})
export type RuntimeInfo = typeof RuntimeInfo.Type

// ---------------------------------------------------------------------------
// Loading progress
// ---------------------------------------------------------------------------

/** Bytes loaded so far for one file. */
export const FileProgress = Schema.Struct({
  loaded: Schema.Finite,
  total: Schema.Finite,
})
export type FileProgress = typeof FileProgress.Type

/**
 * One step of a model load, normalised from the Transformers.js progress
 * callback. Every event names the model so a single stream can carry several
 * loads. `FileInitiate` → `FileDownload` → `FileProgress`* → `FileDone` is
 * emitted per file; `ModelProgress` aggregates all files of one load;
 * `ModelReady` ends a successful load and `ModelFailed` a failed one.
 */
export const ProgressEvent = Schema.Union([
  Schema.Struct({
    _tag: Schema.tag('FileInitiate'),
    modelId: Schema.String,
    file: Schema.String,
  }),
  Schema.Struct({
    _tag: Schema.tag('FileDownload'),
    modelId: Schema.String,
    file: Schema.String,
  }),
  Schema.Struct({
    _tag: Schema.tag('FileProgress'),
    modelId: Schema.String,
    file: Schema.String,
    loaded: Schema.Finite,
    total: Schema.Finite,
  }),
  Schema.Struct({
    _tag: Schema.tag('FileDone'),
    modelId: Schema.String,
    file: Schema.String,
  }),
  Schema.Struct({
    _tag: Schema.tag('ModelProgress'),
    modelId: Schema.String,
    loaded: Schema.Finite,
    total: Schema.Finite,
    files: Schema.Record(Schema.String, FileProgress),
  }),
  Schema.Struct({
    _tag: Schema.tag('ModelReady'),
    modelId: Schema.String,
    info: ModelInfo,
  }),
  Schema.Struct({
    _tag: Schema.tag('ModelFailed'),
    modelId: Schema.String,
    error: TransformersError,
  }),
])
export type ProgressEvent = typeof ProgressEvent.Type

// ---------------------------------------------------------------------------
// Chat messages
// ---------------------------------------------------------------------------

/** Raw mono PCM samples. Transferred, not copied, across a worker boundary. */
export const PcmSamples = Transferable.schema(
  Schema.instanceOf(globalThis.Float32Array<ArrayBufferLike>, {
    expected: 'Float32Array',
  }),
  samples => [samples.buffer as ArrayBuffer],
)

/** Image bytes. Transferred, not copied, across a worker boundary. */
export const ImageBytes = Transferable.Uint8Array

export const TextPart = Schema.Struct({
  type: Schema.tag('text'),
  text: Schema.String,
})
export type TextPart = typeof TextPart.Type

/** An image given either as bytes with a media type or as a URL the engine can fetch. */
export const ImagePart = Schema.Struct({
  type: Schema.tag('image'),
  source: Schema.Union([
    Schema.Struct({
      kind: Schema.tag('bytes'),
      data: ImageBytes,
      mediaType: Schema.String,
    }),
    Schema.Struct({ kind: Schema.tag('url'), url: Schema.String }),
  ]),
})
export type ImagePart = typeof ImagePart.Type

/** Decoded audio: mono samples at `sampleRate` hertz. */
export const AudioPart = Schema.Struct({
  type: Schema.tag('audio'),
  samples: PcmSamples,
  sampleRate: Schema.Int,
})
export type AudioPart = typeof AudioPart.Type

export const ContentPart = Schema.Union([TextPart, ImagePart, AudioPart])
export type ContentPart = typeof ContentPart.Type

/** A tool invocation the assistant made earlier in the conversation. */
export const ToolCall = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Decoded arguments; chat templates serialise them themselves. */
  arguments: Schema.Json,
})
export type ToolCall = typeof ToolCall.Type

/**
 * One turn in the format Hugging Face chat templates expect. `content` is a
 * string for text-only turns and a list of parts when media is attached.
 * Assistant turns may carry `toolCalls`; tool turns carry `toolCallId` and
 * `name` and their `content` is the JSON-encoded result.
 */
export const ChatMessage = Schema.Struct({
  role: Schema.Literals(['system', 'user', 'assistant', 'tool']),
  content: Schema.Union([Schema.String, Schema.Array(ContentPart)]),
  toolCalls: Schema.optionalKey(Schema.Array(ToolCall)),
  toolCallId: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
})
export type ChatMessage = typeof ChatMessage.Type

/** A tool the model may call, in JSON Schema form. */
export const ToolDefinition = Schema.Struct({
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  /** JSON Schema (draft 2020-12) of the parameters object. */
  parameters: Schema.Json,
})
export type ToolDefinition = typeof ToolDefinition.Type

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

/** Sampling and length controls passed to `model.generate`. */
export const GenerationOptions = Schema.Struct({
  maxNewTokens: Schema.Int,
  /** Sample instead of taking the arg-max. */
  doSample: Schema.Boolean,
  temperature: Schema.optionalKey(Schema.Finite),
  topP: Schema.optionalKey(Schema.Finite),
  topK: Schema.optionalKey(Schema.Int),
  repetitionPenalty: Schema.optionalKey(Schema.Finite),
  /** Generation stops when the decoded output ends with one of these; the match is removed. */
  stopSequences: Schema.Array(Schema.String),
})
export type GenerationOptions = typeof GenerationOptions.Type

export const defaultGenerationOptions: GenerationOptions = {
  maxNewTokens: 1024,
  doSample: false,
  stopSequences: [],
}

/**
 * Constrains decoding so the output satisfies a JSON Schema or a regular
 * expression (grammar-guided decoding through
 * `@huggingface/transformers-structured-output`).
 */
export const ResponseFormat = Schema.Union([
  Schema.Struct({ type: Schema.tag('json_schema'), schema: Schema.Json }),
  Schema.Struct({ type: Schema.tag('regex'), regex: Schema.String }),
])
export type ResponseFormat = typeof ResponseFormat.Type

/** Extra arguments for `apply_chat_template`. */
export const TemplateOptions = Schema.Struct({
  /** Sets `enable_thinking` for templates that support it (Qwen3 and friends). */
  enableThinking: Schema.optionalKey(Schema.Boolean),
  /** Any other keyword arguments the template reads. */
  kwargs: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
})
export type TemplateOptions = typeof TemplateOptions.Type

export const GenerateRequest = Schema.Struct({
  model: ModelSpec,
  messages: Schema.Array(ChatMessage),
  /** Rendered into the chat template; omitted when the model may not call tools. */
  tools: Schema.optionalKey(Schema.Array(ToolDefinition)),
  responseFormat: Schema.optionalKey(ResponseFormat),
  options: GenerationOptions,
  template: TemplateOptions,
})
export type GenerateRequest = typeof GenerateRequest.Type

/** Why generation ended on the engine's side. */
export const FinishReason = Schema.Literals(['stop', 'length', 'stop-sequence'])
export type FinishReason = typeof FinishReason.Type

/**
 * What the engine emits while generating. `Start` arrives once the prompt is
 * tokenised, `TextDelta` carries decoded text as it is produced (special
 * tokens other than reasoning and tool-call markers are already dropped), and
 * `Finish` closes the stream with the full output, which equals the
 * concatenated deltas.
 */
export const GenerateEvent = Schema.Union([
  Schema.Struct({ _tag: Schema.tag('Start'), inputTokens: Schema.Int }),
  Schema.Struct({ _tag: Schema.tag('TextDelta'), text: Schema.String }),
  Schema.Struct({
    _tag: Schema.tag('Finish'),
    reason: FinishReason,
    inputTokens: Schema.Int,
    outputTokens: Schema.Int,
    text: Schema.String,
  }),
])
export type GenerateEvent = typeof GenerateEvent.Type

// ---------------------------------------------------------------------------
// Embeddings and tokenization
// ---------------------------------------------------------------------------

export const Pooling = Schema.Literals(['mean', 'cls', 'last_token'])
export type Pooling = typeof Pooling.Type

export const EmbedRequest = Schema.Struct({
  model: ModelSpec,
  inputs: Schema.Array(Schema.String),
  pooling: Pooling,
  /** L2-normalise each vector. */
  normalize: Schema.Boolean,
})
export type EmbedRequest = typeof EmbedRequest.Type

export const EmbedResponse = Schema.Struct({
  /** One vector per input, in input order. */
  embeddings: Schema.Array(Schema.Array(Schema.Finite)),
  /** Non-padding tokens across all inputs. */
  inputTokens: Schema.Int,
})
export type EmbedResponse = typeof EmbedResponse.Type

/** Either raw text or a conversation rendered through the chat template. */
export const TokenizeInput = Schema.Union([
  Schema.Struct({ _tag: Schema.tag('Text'), text: Schema.String }),
  Schema.Struct({
    _tag: Schema.tag('Messages'),
    messages: Schema.Array(ChatMessage),
    tools: Schema.optionalKey(Schema.Array(ToolDefinition)),
  }),
])
export type TokenizeInput = typeof TokenizeInput.Type

export const TokenizeRequest = Schema.Struct({
  model: ModelSpec,
  input: TokenizeInput,
})
export type TokenizeRequest = typeof TokenizeRequest.Type

export const TokenizeResponse = Schema.Struct({
  ids: Schema.Array(Schema.Int),
})
export type TokenizeResponse = typeof TokenizeResponse.Type

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

/**
 * One typed question about the state: the instructions and the texts of its
 * options, which the model scores against each other. A yes/no question has
 * the options `no` and `yes`, in that order.
 */
export const DecisionQuestion = Schema.Struct({
  instructions: Schema.String,
  /** Option texts as the model reads them, in the order their probabilities come back. */
  options: Schema.Array(Schema.String),
})
export type DecisionQuestion = typeof DecisionQuestion.Type

/**
 * How a request is fitted into the model's context and scored. Every field
 * left out takes the value the model's configuration ships (open-jev: 512
 * tokens, 256 of them state, temperature 1.05; kev: 8192 tokens per question
 * branch, all of them state, temperature 1).
 */
export const DecisionOptions = Schema.Struct({
  /** Softmax temperature; must be positive. */
  temperature: Schema.optionalKey(Schema.Finite),
  /** State tokens kept at most; the state is cut further when the questions need the room. */
  maxStateTokens: Schema.optionalKey(Schema.Int),
  /** Context limit: the whole sequence for open-jev, the state plus one question for kev. */
  maxLength: Schema.optionalKey(Schema.Int),
  /** `cut` (the default) drops the state tokens that do not fit; `error` fails with `UnsupportedInput`. */
  truncation: Schema.optionalKey(Schema.Literals(['cut', 'error'])),
})
export type DecisionOptions = typeof DecisionOptions.Type

export const DecideRequest = Schema.Struct({
  model: ModelSpec,
  /** The text the questions are about. */
  state: Schema.String,
  questions: Schema.Array(DecisionQuestion),
  options: DecisionOptions,
})
export type DecideRequest = typeof DecideRequest.Type

export const DecideResponse = Schema.Struct({
  /** Per question, the probability of each option in request order; each list sums to 1. */
  probabilities: Schema.Array(Schema.Array(Schema.Finite)),
  /** Tokens in the sequence the model read. */
  inputTokens: Schema.Int,
  /** State tokens that made it into the sequence. */
  stateTokens: Schema.Int,
  /** Whether trailing state tokens were dropped to fit. */
  stateTruncated: Schema.Boolean,
})
export type DecideResponse = typeof DecideResponse.Type

// ---------------------------------------------------------------------------
// Model cache
// ---------------------------------------------------------------------------

/**
 * One model file the browser's Cache API holds. Transformers.js stores every
 * downloaded file under its remote URL in the cache named
 * `TransformersConfig.cacheKey`; the engine parses the model id and the path
 * inside the repository back out of that URL.
 */
export const CachedFile = Schema.Struct({
  /** The model the file belongs to (`onnx-community/Qwen3-0.6B-ONNX`). */
  modelId: Schema.String,
  /** The cache key: the URL the file was downloaded from. */
  url: Schema.String,
  /** Path inside the repository (`onnx/model_q4f16.onnx`). */
  file: Schema.String,
  /** Bytes, from the cached `content-length`; `undefined` when unknown. */
  size: Schema.UndefinedOr(Schema.Int),
})
export type CachedFile = typeof CachedFile.Type
