import type { Schema } from 'effect'

import type {
  AudioPart,
  ChatMessage,
  ContentPart,
  ImagePart,
  ToolCall,
  ToolDefinition,
} from '../../Protocol'

/**
 * `ChatMessage` → the message shape Hugging Face chat templates read. The
 * protocol uses camelCase keys and carries media inline; templates expect
 * `tool_calls` / `tool_call_id` and bare `{ type: 'image' }` /
 * `{ type: 'audio' }` placeholders, with the media handed to the processor
 * separately and in order. Pure.
 *
 * @module
 */

/** One content item of a templated message. */
export type TemplateContent =
  | { type: 'text'; text: string }
  | { type: 'image' }
  | { type: 'audio' }

/** A tool call in the OpenAI-style shape templates iterate over. */
export interface TemplateToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: Schema.Json }
}

/** A message ready for `apply_chat_template`. */
export interface TemplateMessage {
  role: ChatMessage['role']
  content: string | Array<TemplateContent>
  tool_calls?: Array<TemplateToolCall>
  tool_call_id?: string
  name?: string
}

/** A tool in the JSON Schema shape `apply_chat_template({ tools })` expects. */
export interface TemplateTool {
  type: 'function'
  function: {
    name: string
    description?: string
    parameters: Schema.Json
  }
}

/** Templated messages plus the media their placeholders stand for. */
export interface TemplateInput {
  readonly messages: Array<TemplateMessage>
  /** Image parts in the order their placeholders appear. */
  readonly images: ReadonlyArray<ImagePart>
  /** Audio parts in the order their placeholders appear. */
  readonly audio: ReadonlyArray<AudioPart>
}

const toContent = (part: ContentPart): TemplateContent => {
  switch (part.type) {
    case 'text':
      return { type: 'text', text: part.text }
    case 'image':
      return { type: 'image' }
    case 'audio':
      return { type: 'audio' }
  }
}

const toToolCall = (call: ToolCall): TemplateToolCall => ({
  id: call.id,
  type: 'function',
  function: { name: call.name, arguments: call.arguments },
})

const toTemplateMessage = (message: ChatMessage): TemplateMessage => ({
  role: message.role,
  content:
    typeof message.content === 'string'
      ? message.content
      : message.content.map(toContent),
  ...(message.toolCalls === undefined
    ? {}
    : { tool_calls: message.toolCalls.map(toToolCall) }),
  ...(message.toolCallId === undefined
    ? {}
    : { tool_call_id: message.toolCallId }),
  ...(message.name === undefined ? {} : { name: message.name }),
})

const parts = (message: ChatMessage): ReadonlyArray<ContentPart> =>
  typeof message.content === 'string' ? [] : message.content

const isImage = (part: ContentPart): part is ImagePart => part.type === 'image'

const isAudio = (part: ContentPart): part is AudioPart => part.type === 'audio'

/** Converts a conversation, collecting its media in order. */
export const toTemplateInput = (
  messages: ReadonlyArray<ChatMessage>,
): TemplateInput => {
  const all = messages.flatMap(parts)
  return {
    messages: messages.map(toTemplateMessage),
    images: all.filter(isImage),
    audio: all.filter(isAudio),
  }
}

/** Wraps tool definitions as `{ type: 'function', function }` schemas. */
export const toTemplateTools = (
  tools: ReadonlyArray<ToolDefinition>,
): Array<TemplateTool> =>
  tools.map(tool => ({
    type: 'function',
    function: {
      name: tool.name,
      ...(tool.description === undefined
        ? {}
        : { description: tool.description }),
      parameters: tool.parameters,
    },
  }))
