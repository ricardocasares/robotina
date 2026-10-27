import { Array, Option, Schema, String, pipe } from 'effect'
import { Submodel, type Update } from 'foldkit'
import {
  type Html,
  type HtmlBuilder,
  type KeyboardModifiers,
} from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import {
  Badge,
  Button,
  Card,
  Icon,
  Kbd,
  Textarea,
  Toggle,
  cn,
} from '@robotina/ui'

// DOMAIN

const CHARACTER_LIMIT = 4096

const SENT_MESSAGE_LIMIT = 4

const SAMPLE_ATTACHMENT_NAME = 'IMG_2041.jpg'

const Format = Schema.Literals(['bold', 'italic', 'strikethrough'])
type Format = typeof Format.Type

const FORMATS: ReadonlyArray<Format> = Format.literals

type FormatDetails = Readonly<{
  marker: string
  label: string
  glyph: string
  className: string
}>

const FORMAT_DETAILS: Readonly<Record<Format, FormatDetails>> = {
  bold: { marker: '*', label: 'Bold', glyph: 'B', className: 'font-bold' },
  italic: { marker: '_', label: 'Italic', glyph: 'I', className: 'italic' },
  strikethrough: {
    marker: '~',
    label: 'Strikethrough',
    glyph: 'S',
    className: 'line-through',
  },
}

type StyledText = Readonly<{ formats: ReadonlyArray<Format>; body: string }>

const unstyled = (text: string): StyledText => ({ formats: [], body: text })

const isWrappedIn = (text: string, marker: string): boolean =>
  String.length(text) > 2 && text.startsWith(marker) && text.endsWith(marker)

const parseStyledText = (text: string): StyledText =>
  Array.reduce(FORMATS, unstyled(text), (styled, format) =>
    isWrappedIn(styled.body, FORMAT_DETAILS[format].marker)
      ? {
          formats: Array.append(styled.formats, format),
          body: String.slice(1, -1)(styled.body),
        }
      : styled,
  )

const styleText = (styled: StyledText): string =>
  Array.reduceRight(FORMATS, styled.body, (text, format) =>
    Array.contains(styled.formats, format)
      ? `${FORMAT_DETAILS[format].marker}${text}${FORMAT_DETAILS[format].marker}`
      : text,
  )

const withMember = <Member>(
  members: ReadonlyArray<Member>,
  member: Member,
  isMember: boolean,
): ReadonlyArray<Member> => {
  if (!isMember) {
    return Array.filter(members, current => current !== member)
  } else if (Array.contains(members, member)) {
    return members
  } else {
    return Array.append(members, member)
  }
}

const isBlank = (text: string): boolean =>
  pipe(text, String.trim, String.isEmpty)

const withFormat = (
  draft: string,
  format: Format,
  isPressed: boolean,
): string => {
  if (isBlank(draft)) {
    return draft
  }

  return styleText(
    modifyFields(parseStyledText(draft), {
      formats: formats => withMember(formats, format, isPressed),
    }),
  )
}

// MODEL

const SentMessage = Schema.Struct({
  id: Schema.Number,
  text: Schema.String,
  maybeAttachment: Schema.Option(Schema.String),
})
type SentMessage = typeof SentMessage.Type

export const Model = Schema.Struct({
  draft: Schema.String,
  maybeAttachment: Schema.Option(Schema.String),
  sentMessages: Schema.Array(SentMessage),
  nextMessageId: Schema.Number,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  draft: '',
  maybeAttachment: Option.none(),
  sentMessages: [
    {
      id: 1,
      text: 'Running late, see you at 7.',
      maybeAttachment: Option.none(),
    },
  ],
  nextMessageId: 2,
})

// MESSAGE

export const Message = defineMessageUnion({
  UpdatedDraft: { value: Schema.String },
  ToggledFormat: { format: Format, isPressed: Schema.Boolean },
  ClickedAttach: {},
  ClickedRemoveAttachment: {},
  ClickedSend: {},
  PressedSendShortcut: {},
})
export type Message = typeof Message.Type

// UPDATE

const isOverLimit = (draft: string): boolean =>
  String.length(draft) > CHARACTER_LIMIT

const canSend = (model: Model): boolean =>
  !isBlank(model.draft) && !isOverLimit(model.draft)

const send = (model: Model): Model => {
  if (!canSend(model)) {
    return model
  }

  return modifyFields(model, {
    draft: () => '',
    maybeAttachment: () => Option.none(),
    sentMessages: sentMessages =>
      Array.takeRight(
        Array.append(sentMessages, {
          id: model.nextMessageId,
          text: String.trim(model.draft),
          maybeAttachment: model.maybeAttachment,
        }),
        SENT_MESSAGE_LIMIT,
      ),
    nextMessageId: nextMessageId => nextMessageId + 1,
  })
}

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    UpdatedDraft: ({ value }) => ({
      model: modifyFields(model, { draft: () => value }),
    }),

    ToggledFormat: ({ format, isPressed }) => ({
      model: modifyFields(model, {
        draft: draft => withFormat(draft, format, isPressed),
      }),
    }),

    ClickedAttach: () => ({
      model: modifyFields(model, {
        maybeAttachment: () => Option.some(SAMPLE_ATTACHMENT_NAME),
      }),
    }),

    ClickedRemoveAttachment: () => ({
      model: modifyFields(model, { maybeAttachment: () => Option.none() }),
    }),

    ClickedSend: () => ({ model: send(model) }),

    PressedSendShortcut: () => ({ model: send(model) }),
  })

// VIEW

const formatCount = (count: number): string => count.toLocaleString('en-US')

const sendShortcut = (
  key: string,
  modifiers: KeyboardModifiers,
): Option.Option<Message> =>
  key === 'Enter' && (modifiers.metaKey || modifiers.ctrlKey)
    ? Option.some(Message.PressedSendShortcut())
    : Option.none()

const sentBubble = (
  sentMessage: SentMessage,
  h: HtmlBuilder<Message>,
): Html => {
  const styled = parseStyledText(sentMessage.text)

  return h.keyed('div')(
    `${sentMessage.id}`,
    [
      h.Class(
        'flex max-w-[85%] flex-col gap-0.5 rounded-lg rounded-br-sm bg-primary px-2.5 py-1.5 text-xs/relaxed text-primary-foreground',
      ),
    ],
    [
      h.p(
        [
          h.Class(
            cn(
              'break-words',
              Array.map(
                styled.formats,
                format => FORMAT_DETAILS[format].className,
              ),
            ),
          ),
        ],
        [styled.body],
      ),
      Option.match(sentMessage.maybeAttachment, {
        onNone: () => h.empty,
        onSome: name => h.span([h.Class('text-[0.625rem] opacity-80')], [name]),
      }),
    ],
  )
}

const sentLog = (model: Model, h: HtmlBuilder<Message>): Html =>
  Array.match(model.sentMessages, {
    onEmpty: () => h.empty,
    onNonEmpty: sentMessages =>
      h.div(
        [
          h.Role('log'),
          h.AriaLabel('Sent messages'),
          h.Class('flex flex-col items-end gap-2'),
        ],
        Array.map(sentMessages, sentMessage => sentBubble(sentMessage, h)),
      ),
  })

const attachmentChip = (name: string, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-1')],
    [
      Badge.view({ variant: 'secondary', children: [name] }, h),
      Button.view(
        {
          variant: 'ghost',
          size: 'icon-xs',
          onClick: Message.ClickedRemoveAttachment(),
          attributes: [h.AriaLabel(`Remove ${name}`)],
          children: [Icon.x('')],
        },
        h,
      ),
    ],
  )

const characterCount = (draft: string, h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Class(cn('tabular-nums', isOverLimit(draft) && 'text-destructive'))],
    [`${formatCount(String.length(draft))} / ${formatCount(CHARACTER_LIMIT)}`],
  )

const formatToggle = (
  model: Model,
  format: Format,
  h: HtmlBuilder<Message>,
): Html =>
  Toggle.view(
    {
      isPressed: Array.contains(parseStyledText(model.draft).formats, format),
      onToggle: isPressed => Message.ToggledFormat({ format, isPressed }),
      isDisabled: isBlank(model.draft),
      variant: 'outline',
      size: 'sm',
      children: [
        h.span(
          [h.Class(FORMAT_DETAILS[format].className)],
          [FORMAT_DETAILS[format].glyph],
        ),
      ],
      attributes: [h.AriaLabel(FORMAT_DETAILS[format].label)],
    },
    h,
  )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Message composer'] }, h),
              Card.description(
                { children: ['Reply to Ana Ruiz from Robotina.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-3',
            children: [
              sentLog(model, h),
              Option.match(model.maybeAttachment, {
                onNone: () => h.empty,
                onSome: name => attachmentChip(name, h),
              }),
              Textarea.view(
                {
                  id: 'message-composer-draft',
                  value: model.draft,
                  onInput: value => Message.UpdatedDraft({ value }),
                  placeholder: 'Write a message',
                  label: ['Message'],
                  description: [characterCount(model.draft, h)],
                  isInvalid: isOverLimit(model.draft),
                  textareaAttributes: [h.OnKeyDownPreventDefault(sendShortcut)],
                },
                h,
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'flex-wrap justify-between gap-2',
            children: [
              h.div(
                [h.Class('flex items-center gap-2')],
                [
                  Toggle.group(
                    {
                      ariaLabel: 'Text formatting',
                      variant: 'outline',
                      size: 'sm',
                      spacing: 0,
                      children: Array.map(FORMATS, format =>
                        formatToggle(model, format, h),
                      ),
                    },
                    h,
                  ),
                  Button.view(
                    {
                      variant: 'outline',
                      size: 'icon-sm',
                      onClick: Message.ClickedAttach(),
                      isDisabled: Option.isSome(model.maybeAttachment),
                      attributes: [h.AriaLabel('Attach a file')],
                      children: [Icon.paperclip('')],
                    },
                    h,
                  ),
                ],
              ),
              h.div(
                [h.Class('flex items-center gap-2')],
                [
                  Kbd.group(
                    {
                      children: [
                        Kbd.view({ children: ['⌘'] }, h),
                        Kbd.view({ children: ['Enter'] }, h),
                      ],
                    },
                    h,
                  ),
                  Button.view(
                    {
                      onClick: Message.ClickedSend(),
                      isDisabled: !canSend(model),
                      children: ['Send'],
                    },
                    h,
                  ),
                ],
              ),
            ],
          },
          h,
        ),
      ],
    },
    h,
  ),
)
