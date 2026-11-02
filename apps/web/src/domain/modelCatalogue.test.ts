import { Array, Option, Order, Schema } from 'effect'
import { describe, expect, test } from 'vitest'

import {
  CATALOGUE,
  DEFAULT_KIND,
  MODEL_KINDS,
  ModelKind,
  capabilityLabel,
  findById,
  kindDescription,
  kindLabel,
  kindTask,
  ofKind,
  toSpec,
} from './modelCatalogue'
import type { Capability, ModelEntry } from './modelCatalogue'

const idsOf = (entries: ReadonlyArray<ModelEntry>): ReadonlyArray<string> =>
  Array.map(entries, entry => entry.id)

const entryWithId = (id: string): ModelEntry => Option.getOrThrow(findById(id))

const LANGUAGE_CAPABILITIES: ReadonlyArray<Capability> = [
  'chat',
  'tools',
  'thinking',
  'vision',
  'audio',
]

const DECISION_CAPABILITIES: ReadonlyArray<Capability> = [
  'classify',
  'rate',
  'probability',
]

const ALL_CAPABILITIES: ReadonlyArray<Capability> = [
  ...LANGUAGE_CAPABILITIES,
  ...DECISION_CAPABILITIES,
]

const CAPABILITY_LABELS: Array<[Capability, string]> = [
  ['chat', 'Chat'],
  ['tools', 'Tools'],
  ['thinking', 'Thinking'],
  ['vision', 'Vision'],
  ['audio', 'Audio'],
  ['classify', 'Classify'],
  ['rate', 'Rate'],
  ['probability', 'Probability'],
]

describe('ModelKind', () => {
  test('lists the kinds in the order of the Models page tabs', () => {
    expect(MODEL_KINDS).toStrictEqual(['language', 'decision'])
  })

  test('the default kind is one of the kinds, and it is language', () => {
    expect(MODEL_KINDS).toContain(DEFAULT_KIND)
    expect(DEFAULT_KIND).toBe('language')
  })
})

describe('CATALOGUE', () => {
  test('is not empty', () => {
    expect(Array.isReadonlyArrayNonEmpty(CATALOGUE)).toBe(true)
  })

  test('has unique ids', () => {
    expect(new Set(idsOf(CATALOGUE)).size).toBe(CATALOGUE.length)
  })

  test('has unique names, so two rows never read alike', () => {
    expect(new Set(Array.map(CATALOGUE, entry => entry.name)).size).toBe(
      CATALOGUE.length,
    )
  })

  test.each(MODEL_KINDS)('has at least one %s model', kind => {
    expect(Array.some(CATALOGUE, entry => entry.kind === kind)).toBe(true)
  })

  test('identifies every model by a Hugging Face repository id', () => {
    expect(
      Array.every(CATALOGUE, entry => /^[\w.-]+\/[\w.-]+$/.test(entry.id)),
    ).toBe(true)
  })

  test('gives every model a positive download size', () => {
    expect(
      Array.every(
        CATALOGUE,
        entry =>
          Number.isFinite(entry.downloadBytes) && entry.downloadBytes > 0,
      ),
    ).toBe(true)
  })

  test('describes every model: name, publisher, parameters and description are filled in', () => {
    expect(
      Array.every(
        CATALOGUE,
        entry =>
          entry.name.trim() !== '' &&
          entry.publisher.trim() !== '' &&
          entry.parameters.trim() !== '' &&
          entry.description.trim() !== '',
      ),
    ).toBe(true)
  })

  test('gives every model at least one capability, with none repeated', () => {
    expect(
      Array.every(
        CATALOGUE,
        entry =>
          Array.isReadonlyArrayNonEmpty(entry.capabilities) &&
          new Set(entry.capabilities).size === entry.capabilities.length,
      ),
    ).toBe(true)
  })

  test('badges a language model with language capabilities only, and chat among them', () => {
    expect(
      Array.every(
        ofKind('language'),
        entry =>
          entry.capabilities.includes('chat') &&
          Array.every(entry.capabilities, capability =>
            LANGUAGE_CAPABILITIES.includes(capability),
          ),
      ),
    ).toBe(true)
  })

  test('badges a decision model with decision capabilities only', () => {
    expect(
      Array.every(ofKind('decision'), entry =>
        Array.every(entry.capabilities, capability =>
          DECISION_CAPABILITIES.includes(capability),
        ),
      ),
    ).toBe(true)
  })

  test('pins a quantisation on every model, because the browser cannot choose one', () => {
    expect(Array.every(CATALOGUE, entry => entry.dtype !== undefined)).toBe(
      true,
    )
  })
})

describe('ofKind', () => {
  test.each(MODEL_KINDS)('returns only %s models', kind => {
    const entries = ofKind(kind)
    expect(Array.isReadonlyArrayNonEmpty(entries)).toBe(true)
    expect(Array.every(entries, entry => entry.kind === kind)).toBe(true)
  })

  test('returns the language models in catalogue order', () => {
    expect(idsOf(ofKind('language'))).toStrictEqual([
      'HuggingFaceTB/SmolLM2-360M-Instruct',
      'onnx-community/Qwen3-0.6B-ONNX',
      'HuggingFaceTB/SmolVLM-256M-Instruct',
      'onnx-community/gemma-4-E2B-it-ONNX',
    ])
  })

  test('returns the decision models in catalogue order', () => {
    expect(idsOf(ofKind('decision'))).toStrictEqual([
      'onnx-community/kev-0.6b-ONNX',
      'onnx-community/open-jev-deberta-v3-large-ONNX',
      'onnx-community/kev-4b-ONNX',
    ])
  })

  test('splits the catalogue between the kinds without losing or repeating an entry', () => {
    const everyKind = Array.flatMap(MODEL_KINDS, ofKind)
    expect(Array.sort(idsOf(everyKind), Order.String)).toStrictEqual(
      Array.sort(idsOf(CATALOGUE), Order.String),
    )
  })

  test('returns the very entries of the catalogue', () => {
    expect(
      Array.every(ofKind('decision'), entry => CATALOGUE.includes(entry)),
    ).toBe(true)
  })
})

describe('findById', () => {
  test('finds an entry by its repository id', () => {
    const maybeEntry = findById('onnx-community/Qwen3-0.6B-ONNX')
    expect(Option.isSome(maybeEntry)).toBe(true)
    expect(Option.map(maybeEntry, entry => entry.name)).toStrictEqual(
      Option.some('Qwen3 0.6B'),
    )
  })

  test('finds every entry of the catalogue', () => {
    expect(
      Array.every(CATALOGUE, entry => Option.isSome(findById(entry.id))),
    ).toBe(true)
  })

  test('finds nothing for an id that is not in the catalogue', () => {
    expect(findById('org/not-a-model')).toStrictEqual(Option.none())
  })

  test('finds nothing for the empty id', () => {
    expect(findById('')).toStrictEqual(Option.none())
  })

  test('matches the id exactly, not by prefix or case', () => {
    expect(findById('onnx-community/qwen3-0.6b-onnx')).toStrictEqual(
      Option.none(),
    )
    expect(findById('onnx-community/Qwen3')).toStrictEqual(Option.none())
  })
})

describe('toSpec', () => {
  test('names the repository of the entry as the model id', () => {
    expect(toSpec(entryWithId('onnx-community/Qwen3-0.6B-ONNX')).modelId).toBe(
      'onnx-community/Qwen3-0.6B-ONNX',
    )
  })

  test('loads a language model for text generation', () => {
    expect(toSpec(entryWithId('onnx-community/Qwen3-0.6B-ONNX')).task).toBe(
      'text-generation',
    )
  })

  test('loads a decision model for decisions', () => {
    expect(toSpec(entryWithId('onnx-community/kev-0.6b-ONNX')).task).toBe(
      'decision',
    )
  })

  test('passes a single dtype through', () => {
    expect(toSpec(entryWithId('onnx-community/Qwen3-0.6B-ONNX')).dtype).toBe(
      'q4f16',
    )
  })

  test('passes the dtype of each file of SmolVLM through', () => {
    expect(
      toSpec(entryWithId('HuggingFaceTB/SmolVLM-256M-Instruct')).dtype,
    ).toStrictEqual({
      embed_tokens: 'fp16',
      vision_encoder: 'q4',
      decoder_model_merged: 'q4',
    })
  })

  test('sets nothing but the model id, the task and the dtype', () => {
    expect(
      toSpec(entryWithId('HuggingFaceTB/SmolLM2-360M-Instruct')),
    ).toStrictEqual({
      modelId: 'HuggingFaceTB/SmolLM2-360M-Instruct',
      task: 'text-generation',
      dtype: 'q4f16',
    })
  })

  test('agrees with the task of the kind for every entry', () => {
    expect(
      Array.every(
        CATALOGUE,
        entry => toSpec(entry).task === kindTask(entry.kind),
      ),
    ).toBe(true)
  })
})

describe('kindLabel', () => {
  test('labels the language tab', () => {
    expect(kindLabel('language')).toBe('Language models')
  })

  test('labels the decision tab', () => {
    expect(kindLabel('decision')).toBe('Decision models')
  })

  test('gives every kind a different label', () => {
    expect(new Set(Array.map(MODEL_KINDS, kindLabel)).size).toBe(
      MODEL_KINDS.length,
    )
  })
})

describe('kindDescription', () => {
  test('describes language models by what they do', () => {
    expect(kindDescription('language')).toContain('Chat')
  })

  test('describes decision models by what they do', () => {
    expect(kindDescription('decision')).toContain('Classify')
  })

  test('gives every kind a different, non-empty description', () => {
    const descriptions = Array.map(MODEL_KINDS, kindDescription)
    expect(new Set(descriptions).size).toBe(MODEL_KINDS.length)
    expect(Array.every(descriptions, description => description !== '')).toBe(
      true,
    )
  })
})

describe('kindTask', () => {
  test('language models are for text generation', () => {
    expect(kindTask('language')).toBe('text-generation')
  })

  test('decision models are for decisions', () => {
    expect(kindTask('decision')).toBe('decision')
  })
})

describe('capabilityLabel', () => {
  test.each(CAPABILITY_LABELS)('%s reads %s', (capability, label) => {
    expect(capabilityLabel(capability)).toBe(label)
  })

  test('gives every capability a different label', () => {
    expect(new Set(Array.map(ALL_CAPABILITIES, capabilityLabel)).size).toBe(
      ALL_CAPABILITIES.length,
    )
  })
})

describe('ModelKind schema', () => {
  test.each(MODEL_KINDS)('accepts %s', kind => {
    expect(Schema.decodeSync(ModelKind)(kind)).toBe(kind)
  })

  test.each(['other', 'Language', '', 'language '])('rejects "%s"', value => {
    expect(() => Schema.decodeUnknownSync(ModelKind)(value)).toThrow()
  })
})
