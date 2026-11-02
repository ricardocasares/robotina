import {
  Effect,
  Fiber,
  Layer,
  Logger,
  ManagedRuntime,
  Option,
  Schema,
  Stream,
  SubscriptionRef,
} from 'effect'
import {
  Chat,
  Decision,
  DecisionModel,
  EmbeddingModel,
  LanguageModel,
  Prompt,
  Tool,
  Toolkit,
} from 'effect/ai'
import type { Response } from 'effect/ai'

import { ModelCache } from '../src/ModelCache'
import * as ModelProgress from '../src/ModelProgress'
import type { Dtype } from '../src/Protocol'
import { TransformersClient } from '../src/TransformersClient'
import * as TransformersConfig from '../src/TransformersConfig'
import * as TransformersDecisionModel from '../src/TransformersDecisionModel'
import * as TransformersEmbeddingModel from '../src/TransformersEmbeddingModel'
import * as TransformersEngine from '../src/TransformersEngine'
import * as TransformersLanguageModel from '../src/TransformersLanguageModel'
import * as TransformersWorker from '../src/TransformersWorker'
import * as Models from '../src/testing/models'

/**
 * The harness page: drives every part of the package by hand so the engine,
 * the parsers and the transports can be watched and debugged in a real
 * browser. Plain DOM, one Effect runtime per transport.
 */

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

const element = <T extends HTMLElement>(id: string, ctor: new () => T): T => {
  const found = document.getElementById(id)
  if (!(found instanceof ctor)) throw new Error(`#${id} is not a ${ctor.name}`)
  return found
}

const ui = {
  runtime: element('runtime', HTMLParagraphElement),
  transport: element('transport', HTMLSelectElement),
  model: element('model', HTMLInputElement),
  models: element('models', HTMLDataListElement),
  dtype: element('dtype', HTMLSelectElement),
  thinking: element('thinking', HTMLInputElement),
  load: element('load', HTMLButtonElement),
  progress: element('progress', HTMLDivElement),
  messages: element('messages', HTMLDivElement),
  form: element('prompt-form', HTMLFormElement),
  prompt: element('prompt', HTMLTextAreaElement),
  image: element('image', HTMLInputElement),
  audio: element('audio', HTMLInputElement),
  tools: element('tools', HTMLInputElement),
  send: element('send', HTMLButtonElement),
  stop: element('stop', HTMLButtonElement),
  embeddingModel: element('embedding-model', HTMLInputElement),
  embeddingInputs: element('embedding-inputs', HTMLTextAreaElement),
  embed: element('embed', HTMLButtonElement),
  embeddingOutput: element('embedding-output', HTMLPreElement),
  decisionModel: element('decision-model', HTMLInputElement),
  decisionState: element('decision-state', HTMLTextAreaElement),
  decisionQuestions: element('decision-questions', HTMLTextAreaElement),
  decide: element('decide', HTMLButtonElement),
  decisionOutput: element('decision-output', HTMLPreElement),
  refreshCache: element('refresh-cache', HTMLButtonElement),
  clearCache: element('clear-cache', HTMLButtonElement),
  cacheList: element('cache-list', HTMLUListElement),
  log: element('log-output', HTMLPreElement),
}

/** Runs a UI action's promise, logging a rejection instead of leaving it unhandled. */
const settle = (action: Promise<unknown>): void => {
  action.catch((error: unknown) => log('action failed', String(error)))
}

const log = (...parts: ReadonlyArray<unknown>): void => {
  const line = parts
    .map(part => (typeof part === 'string' ? part : JSON.stringify(part)))
    .join(' ')
  ui.log.textContent =
    `${new Date().toISOString().slice(11, 19)} ${line}\n${ui.log.textContent ?? ''}`.slice(
      0,
      20_000,
    )
}

for (const id of [
  Models.SMOLLM2,
  Models.QWEN3,
  Models.SMOLVLM,
  Models.TINY_TEXT,
  Models.TINY_MULTIMODAL,
  'onnx-community/gemma-3n-E2B-it-ONNX',
  'onnx-community/gemma-4-E2B-it-ONNX',
  'onnx-community/LFM2-350M-ONNX',
  'onnx-community/LFM2.5-VL-450M-ONNX',
]) {
  const option = document.createElement('option')
  option.value = id
  ui.models.append(option)
}

const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(1)} MB`

// ---------------------------------------------------------------------------
// Tools the chat can call
// ---------------------------------------------------------------------------

const GetWeather = Tool.make('get_weather', {
  description: 'Current weather for a city',
  parameters: Schema.Struct({
    city: Schema.String.annotate({ description: 'City name' }),
  }),
  success: Schema.Struct({
    city: Schema.String,
    temperatureC: Schema.Number,
    sky: Schema.String,
  }),
})

const GetTime = Tool.make('get_time', {
  description: 'The current date and time in ISO 8601 format',
  parameters: Schema.Struct({}),
  success: Schema.String,
})

const HarnessToolkit = Toolkit.make(GetWeather, GetTime)

const HarnessToolkitLayer = HarnessToolkit.toLayer(
  Effect.succeed(
    HarnessToolkit.of({
      get_weather: ({ city }) =>
        Effect.succeed({
          city,
          temperatureC: 17 + (city.length % 9),
          sky: city.length % 2 === 0 ? 'clear' : 'overcast',
        }),
      get_time: () => Effect.sync(() => new Date().toISOString()),
    }),
  ),
)

// ---------------------------------------------------------------------------
// Engine runtime
// ---------------------------------------------------------------------------

type Transport = 'main' | 'worker' | 'service-worker'

const transportLayer = (transport: Transport) => {
  switch (transport) {
    case 'main':
      return TransformersEngine.layer
    case 'worker':
      return TransformersWorker.layer(
        () =>
          new Worker(new URL('./worker.ts', import.meta.url), {
            type: 'module',
          }),
      )
    case 'service-worker':
      return TransformersWorker.layerServiceWorker({
        register: () =>
          navigator.serviceWorker.register(
            new URL('./sw.ts', import.meta.url),
            { type: 'module' },
          ),
      })
  }
}

const engineLayer = (transport: Transport) =>
  Layer.mergeAll(
    ModelCache.layer.pipe(Layer.provideMerge(transportLayer(transport))),
    HarnessToolkitLayer,
    Logger.layer([Logger.consolePretty()]),
  ).pipe(
    Layer.provide(
      TransformersConfig.layer({
        wasmPaths: '/ort/',
        logLevel: 'info',
        // The embeddings and decisions panels build a provider per click;
        // keep the model resident in between so the next click reuses it
        // instead of loading it again.
        modelIdleTimeToLiveMillis: 5 * 60 * 1000,
      }),
    ),
  )

const makeRuntime = (transport: Transport) =>
  ManagedRuntime.make(engineLayer(transport))

type Runtime = ReturnType<typeof makeRuntime>

let runtime: Runtime | undefined
let chat: Chat.Chat | undefined
let residency: Fiber.Fiber<unknown, unknown> | undefined
let generation: Fiber.Fiber<unknown, unknown> | undefined

/** SmolVLM needs the per-file quantisation of the Hugging Face demo; one dtype for every file yields blank output. */
const SMOLVLM_DTYPE = {
  embed_tokens: 'fp16',
  vision_encoder: 'q4',
  decoder_model_merged: 'q4',
} as const

const languageConfig = (): TransformersLanguageModel.ConfigService => ({
  dtype: ui.model.value.includes('SmolVLM')
    ? SMOLVLM_DTYPE
    : Option.getOrUndefined(
        Schema.decodeUnknownOption(Schema.Literals(DTYPES))(ui.dtype.value),
      ),
  enableThinking: ui.thinking.checked,
  generation: { maxNewTokens: 512 },
})

const DTYPES = [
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
] as const satisfies ReadonlyArray<Dtype>

const renderProgress = (
  snapshots: ReadonlyMap<string, ModelProgress.Snapshot>,
): void => {
  ui.progress.replaceChildren()
  for (const snapshot of snapshots.values()) {
    const block = document.createElement('div')
    const title = document.createElement('strong')
    title.textContent = `${snapshot.modelId} · ${snapshot.status} · ${Math.round(snapshot.progress * 100)}% (${megabytes(snapshot.loaded)} / ${megabytes(snapshot.total)})`
    block.append(title)
    const bar = document.createElement('progress')
    bar.max = 1
    bar.value = snapshot.progress
    block.append(bar)
    for (const [file, progress] of Object.entries(snapshot.files)) {
      const row = document.createElement('div')
      row.className = 'file'
      const name = document.createElement('span')
      name.textContent = file
      const amount = document.createElement('span')
      amount.textContent = `${megabytes(progress.loaded)} / ${megabytes(progress.total)}`
      row.append(name, amount)
      block.append(row)
    }
    if (snapshot.error) {
      const error = document.createElement('div')
      error.textContent = snapshot.error.message
      block.append(error)
    }
    ui.progress.append(block)
  }
}

const startEngine = async (transport: Transport): Promise<void> => {
  await stopEngine()
  log('starting engine', transport)
  const next = makeRuntime(transport)
  runtime = next
  ui.runtime.textContent = 'probing runtime…'
  await next.runPromise(
    Effect.gen(function* () {
      const client = yield* TransformersClient
      const info = yield* client.info
      ui.runtime.textContent = `Transformers.js ${info.version} · ${info.environment} · WebGPU ${info.webgpu ? 'yes' : 'no'}${info.adapter ? ` (${info.adapter.vendor} ${info.adapter.architecture})` : ''} · fp16 ${info.fp16 ? 'yes' : 'no'}`
      log('runtime', info)
    }).pipe(
      Effect.catchCause(cause =>
        Effect.sync(() => log('runtime failed', String(cause))),
      ),
    ),
  )
  next.runFork(
    Effect.gen(function* () {
      const client = yield* TransformersClient
      const snapshots = yield* ModelProgress.snapshots(client.progress)
      yield* SubscriptionRef.changes(snapshots).pipe(
        Stream.runForEach(map => Effect.sync(() => renderProgress(map))),
      )
    }).pipe(Effect.scoped),
  )
  chat = await next.runPromise(Chat.empty)
  await refreshCache()
}

const stopEngine = async (): Promise<void> => {
  if (generation) await runtime?.runPromise(Fiber.interrupt(generation))
  if (residency) await runtime?.runPromise(Fiber.interrupt(residency))
  generation = undefined
  residency = undefined
  const previous = runtime
  runtime = undefined
  chat = undefined
  if (previous) await previous.dispose()
}

const loadModel = (): void => {
  if (!runtime) return
  const model = ui.model.value.trim()
  const config = languageConfig()
  if (residency) runtime.runFork(Fiber.interrupt(residency))
  log('loading', model, config)
  residency = runtime.runFork(
    TransformersLanguageModel.load({ model, config }).pipe(
      Effect.tap(info => Effect.sync(() => log('ready', info))),
      Effect.andThen(Effect.never),
      Effect.scoped,
      Effect.catchCause(cause =>
        Effect.sync(() => log('load failed', String(cause))),
      ),
    ),
  )
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

const bubble = (role: string): HTMLDivElement => {
  const div = document.createElement('div')
  div.className = `message ${role}`
  ui.messages.append(div)
  return div
}

const fileBytes = async (input: HTMLInputElement) => {
  const file = input.files?.[0]
  if (!file) return undefined
  return {
    mediaType: file.type,
    data: new Uint8Array(await file.arrayBuffer()),
    fileName: file.name,
  }
}

const userMessage = async (text: string): Promise<Prompt.MessageEncoded> => {
  const image = await fileBytes(ui.image)
  const audio = await fileBytes(ui.audio)
  const content: Array<Prompt.UserMessagePartEncoded> = [
    { type: 'text', text },
    ...(image ? [{ type: 'file' as const, ...image }] : []),
    ...(audio ? [{ type: 'file' as const, ...audio }] : []),
  ]
  return { role: 'user', content }
}

type Part = Response.AnyPart

const renderPart = (
  target: {
    readonly text: HTMLDivElement
    reasoning?: HTMLDivElement
    readonly tools: HTMLDivElement
  },
  part: Part,
): void => {
  switch (part.type) {
    case 'reasoning-delta': {
      if (!target.reasoning) {
        target.reasoning = document.createElement('div')
        target.reasoning.className = 'reasoning'
        target.text.before(target.reasoning)
      }
      target.reasoning.textContent += part.delta
      return
    }
    case 'text-delta':
      target.text.textContent += part.delta
      return
    case 'tool-call':
      target.tools.textContent += `→ ${part.name}(${JSON.stringify(part.params)})\n`
      return
    case 'tool-result':
      target.tools.textContent += `← ${part.name}: ${JSON.stringify(part.result)}\n`
      return
    case 'finish':
      target.tools.textContent += `finish: ${part.reason} · in ${part.usage.inputTokens.total ?? '?'} · out ${part.usage.outputTokens.total ?? '?'}\n`
      return
    default:
      return
  }
}

const send = async (text: string): Promise<void> => {
  if (!runtime || !chat) return
  const session = chat
  bubble('user').textContent = text
  const assistant = bubble('assistant')
  const target = {
    text: document.createElement('div'),
    tools: Object.assign(document.createElement('div'), { className: 'tool' }),
  }
  assistant.append(target.text, target.tools)
  const message = await userMessage(text)
  ui.image.value = ''
  ui.audio.value = ''
  ui.stop.disabled = false
  const model = TransformersLanguageModel.model(
    ui.model.value.trim(),
    languageConfig(),
  )
  const started = performance.now()
  const stream = ui.tools.checked
    ? session.streamText({ prompt: [message], toolkit: HarnessToolkit })
    : session.streamText({ prompt: [message] })
  generation = runtime.runFork(
    stream.pipe(
      Stream.runForEach(part => Effect.sync(() => renderPart(target, part))),
      Effect.provide(model),
      Effect.tap(() =>
        Effect.sync(() =>
          log(`done in ${Math.round(performance.now() - started)} ms`),
        ),
      ),
      Effect.catchCause(cause =>
        Effect.sync(() => {
          target.tools.textContent += `error: ${String(cause)}\n`
          log('generation failed', String(cause))
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          ui.stop.disabled = true
          generation = undefined
        }),
      ),
    ),
  )
}

// ---------------------------------------------------------------------------
// Embeddings
// ---------------------------------------------------------------------------

const cosine = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number => {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += (a[i] ?? 0) * (b[i] ?? 0)
    na += (a[i] ?? 0) ** 2
    nb += (b[i] ?? 0) ** 2
  }
  return dot / Math.sqrt(na * nb)
}

const embed = async (): Promise<void> => {
  if (!runtime) return
  const inputs = ui.embeddingInputs.value
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
  ui.embeddingOutput.textContent = 'embedding…'
  await runtime.runPromise(
    Effect.gen(function* () {
      const model = yield* EmbeddingModel.EmbeddingModel
      const response = yield* model.embedMany(inputs)
      const vectors = response.embeddings.map(embedding => embedding.vector)
      const lines = [
        `${vectors.length} vectors of ${vectors[0]?.length ?? 0} dimensions, ${response.usage.inputTokens ?? '?'} input tokens`,
        '',
      ]
      inputs.forEach((a, i) => {
        inputs.forEach((b, j) => {
          if (j <= i) return
          lines.push(
            `${cosine(vectors[i] ?? [], vectors[j] ?? []).toFixed(3)}  "${a}" ↔ "${b}"`,
          )
        })
      })
      ui.embeddingOutput.textContent = lines.join('\n')
    }).pipe(
      Effect.provide(
        TransformersEmbeddingModel.layer({
          model: ui.embeddingModel.value.trim(),
        }),
      ),
      Effect.catchCause(cause =>
        Effect.sync(() => {
          ui.embeddingOutput.textContent = String(cause)
        }),
      ),
    ),
  )
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

/** `label` or `label: description`. */
const criterion = (option: string): readonly [string, string] => {
  const colon = option.indexOf(':')
  return colon < 0
    ? [option, '']
    : [option.slice(0, colon).trim(), option.slice(colon + 1).trim()]
}

/** One line of the questions box; `Decision` constructors throw on bad input. */
const parseDecision = (
  line: string,
): Exclude<Decision.Any, Decision.Locate> => {
  const [head = '', ...options] = line.split('|').map(part => part.trim())
  const [kind, instructions] = criterion(head)
  switch (kind) {
    case 'choice':
      return Decision.classify({
        instructions,
        criteria: Object.fromEntries(options.map(criterion)),
      })
    case 'score':
      return Decision.rate({ instructions, criteria: options })
    case 'probability':
      return Decision.probability({ instructions })
    default:
      throw new Error(`unknown decision kind "${kind}" in: ${line}`)
  }
}

const distribution = (probabilities: Readonly<Record<string, number>>) =>
  Object.entries(probabilities)
    .map(([label, probability]) => `${label} ${probability.toFixed(2)}`)
    .join(' · ')

const describeAnswer = (
  decision: Decision.Any,
  answer: Decision.Answer<Decision.Any>,
): ReadonlyArray<string> => {
  if (decision._tag === 'Probability' && 'probability' in answer) {
    return [`p(yes) ${answer.probability.toFixed(3)}`]
  }
  if ('rating' in answer) {
    return [
      `rating ${answer.rating.toFixed(2)} (${answer.label}), confidence ${answer.confidence?.toFixed(2) ?? '?'}`,
      `  ${distribution(answer.probabilities)}`,
    ]
  }
  if ('label' in answer) {
    return [
      `${answer.label}, confidence ${answer.confidence?.toFixed(2) ?? '?'}`,
      `  ${distribution(answer.probabilities)}`,
    ]
  }
  return [JSON.stringify(answer)]
}

const decide = async (): Promise<void> => {
  if (!runtime) return
  const lines = ui.decisionQuestions.value
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
  ui.decisionOutput.textContent = 'deciding…'
  await runtime.runPromise(
    Effect.gen(function* () {
      const decisions = Object.fromEntries(
        lines.map((line, index) => [`q${index + 1}`, parseDecision(line)]),
      )
      const definition = Decision.make({ input: Schema.String, decisions })
      const started = performance.now()
      const { answers, usage } = yield* DecisionModel.decide(definition, {
        input: ui.decisionState.value,
      })
      const millis = Math.round(performance.now() - started)
      ui.decisionOutput.textContent = [
        ...Object.entries(decisions).flatMap(([key, decision]) => {
          const answer = answers[key]
          return answer === undefined
            ? []
            : [
                `${key} ${decision._tag}: ${describeAnswer(decision, answer).join('\n')}`,
              ]
        }),
        '',
        `${usage.inputTokens ?? '?'} input tokens · ${millis} ms (including a load, if the model was not resident)`,
      ].join('\n')
    }).pipe(
      Effect.provide(
        TransformersDecisionModel.layer({
          model: ui.decisionModel.value.trim(),
        }),
      ),
      Effect.catchCause(cause =>
        Effect.sync(() => {
          ui.decisionOutput.textContent = String(cause)
        }),
      ),
    ),
  )
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

const refreshCache = async (): Promise<void> => {
  if (!runtime) return
  await runtime.runPromise(
    Effect.gen(function* () {
      const cache = yield* ModelCache
      const models = yield* cache.models
      ui.cacheList.replaceChildren()
      for (const modelId of models) {
        const size = yield* cache.size(modelId)
        const files = yield* cache.files(modelId)
        const item = document.createElement('li')
        item.textContent = `${modelId} · ${files.length} files · ${megabytes(size)} `
        const remove = document.createElement('button')
        remove.textContent = 'remove'
        remove.onclick = () => {
          void runtime?.runPromise(cache.remove(modelId)).then(refreshCache)
        }
        item.append(remove)
        ui.cacheList.append(item)
      }
    }).pipe(
      Effect.catchCause(cause =>
        Effect.sync(() => log('cache failed', String(cause))),
      ),
    ),
  )
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

ui.transport.onchange = () => {
  const value = ui.transport.value
  if (value === 'main' || value === 'worker' || value === 'service-worker') {
    settle(startEngine(value))
  }
}
ui.load.onclick = loadModel
ui.form.onsubmit = event => {
  event.preventDefault()
  const text = ui.prompt.value.trim()
  if (text.length === 0) return
  ui.prompt.value = ''
  settle(send(text))
}
ui.stop.onclick = () => {
  if (runtime && generation) runtime.runFork(Fiber.interrupt(generation))
}
ui.embed.onclick = () => settle(embed())
ui.decide.onclick = () => settle(decide())
ui.refreshCache.onclick = () => settle(refreshCache())
ui.clearCache.onclick = () => {
  if (!runtime) return
  settle(
    runtime
      .runPromise(
        Effect.gen(function* () {
          const cache = yield* ModelCache
          yield* cache.clear
        }),
      )
      .then(refreshCache),
  )
}

settle(startEngine('worker'))
