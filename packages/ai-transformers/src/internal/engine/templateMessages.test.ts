import { assert, describe, it } from '@effect/vitest'

import type { ChatMessage } from '../../Protocol'
import { toTemplateInput, toTemplateTools } from './templateMessages'

describe('templateMessages', () => {
  it('renames tool fields and wraps tool calls', () => {
    const messages: ReadonlyArray<ChatMessage> = [
      {
        role: 'assistant',
        content: '',
        toolCalls: [
          { id: 'call_1', name: 'weather', arguments: { city: 'Lisbon' } },
        ],
      },
      {
        role: 'tool',
        content: '{"temp":21}',
        toolCallId: 'call_1',
        name: 'weather',
      },
    ]
    const { messages: rendered } = toTemplateInput(messages)
    assert.deepStrictEqual(rendered, [
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'weather', arguments: { city: 'Lisbon' } },
          },
        ],
      },
      {
        role: 'tool',
        content: '{"temp":21}',
        tool_call_id: 'call_1',
        name: 'weather',
      },
    ])
  })

  it('replaces media with placeholders and collects it in order', () => {
    const first = new Float32Array([0, 1])
    const second = new Float32Array([1, 0])
    const image = new Uint8Array([137, 80, 78, 71])
    const { messages, images, audio } = toTemplateInput([
      {
        role: 'user',
        content: [
          { type: 'audio', samples: first, sampleRate: 16000 },
          { type: 'text', text: 'and' },
          {
            type: 'image',
            source: { kind: 'bytes', data: image, mediaType: 'image/png' },
          },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'audio', samples: second, sampleRate: 8000 },
          {
            type: 'image',
            source: { kind: 'url', url: 'https://example.com/a.png' },
          },
        ],
      },
    ])
    assert.deepStrictEqual(
      messages.map(message => message.content),
      [
        [{ type: 'audio' }, { type: 'text', text: 'and' }, { type: 'image' }],
        [{ type: 'audio' }, { type: 'image' }],
      ],
    )
    assert.deepStrictEqual(
      audio.map(part => part.samples),
      [first, second],
    )
    assert.deepStrictEqual(
      images.map(part => part.source.kind),
      ['bytes', 'url'],
    )
  })

  it('wraps tools as function schemas', () => {
    assert.deepStrictEqual(
      toTemplateTools([
        {
          name: 'weather',
          description: 'Current weather',
          parameters: { type: 'object' },
        },
        { name: 'time', parameters: { type: 'object' } },
      ]),
      [
        {
          type: 'function',
          function: {
            name: 'weather',
            description: 'Current weather',
            parameters: { type: 'object' },
          },
        },
        {
          type: 'function',
          function: { name: 'time', parameters: { type: 'object' } },
        },
      ],
    )
  })
})
