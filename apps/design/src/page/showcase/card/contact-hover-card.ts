import { Array, Option, Record, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Button, Card, HoverCard } from '@whatsabi/ui'

// DOMAIN

const ContactId = Schema.Literals(['ana', 'marcos', 'beatriz'])
type ContactId = typeof ContactId.Type

type Contact = Readonly<{
  id: ContactId
  name: string
  initials: string
  status: string
  phone: string
  lastMessage: string
  lastSeen: string
}>

const CONTACTS: ReadonlyArray<Contact> = [
  {
    id: 'ana',
    name: 'Ana Souza',
    initials: 'AS',
    status: 'Available',
    phone: '+55 11 91234 5678',
    lastMessage: 'Landing at 9, can you pick me up?',
    lastSeen: 'online now',
  },
  {
    id: 'marcos',
    name: 'Marcos Lima',
    initials: 'ML',
    status: 'At the gym',
    phone: '+351 912 345 678',
    lastMessage: 'Sent you the invoice, check your email.',
    lastSeen: 'last seen 12 minutes ago',
  },
  {
    id: 'beatriz',
    name: 'Beatriz Costa',
    initials: 'BC',
    status: 'In a meeting until 3 pm',
    phone: '+34 612 345 678',
    lastMessage: 'The book club moved to Thursday.',
    lastSeen: 'last seen yesterday at 22:40',
  },
]

const cardId = (contactId: ContactId): string => `contact-card-${contactId}`

// MODEL

export const Model = Schema.Struct({
  contactCards: Schema.Record(Schema.String, HoverCard.Model),
  maybeOpenedChat: Schema.Option(ContactId),
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  contactCards: Record.fromEntries(
    Array.map(CONTACTS, contact => [
      contact.id,
      HoverCard.init({ id: cardId(contact.id), isAnimated: true }),
    ]),
  ),
  maybeOpenedChat: Option.none(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotContactCardMessage: { contactId: ContactId, message: HoverCard.Message },
  ClickedOpenChat: { contactId: ContactId },
})
export type Message = typeof Message.Type

// UPDATE

const ignoreHoverCardOutMessage = HoverCard.OutMessage.match<
  Update.Step<Model, Message>
>({
  Opened: () => model => ({ model }),
  Closed: () => model => ({ model }),
})

const readContactCard = (model: Model, contactId: ContactId) =>
  Record.get(model.contactCards, contactId)

const writeContactCard = (
  model: Model,
  contactId: ContactId,
  nextContactCard: HoverCard.Model,
) =>
  modifyFields(model, {
    contactCards: Record.set(contactId, nextContactCard),
  })

const foldContactCard = Update.foldChildAt({
  update: HoverCard.update,
  readAt: readContactCard,
  writeAt: writeContactCard,
  toParentMessage: (contactId, message) =>
    Message.GotContactCardMessage({ contactId, message }),
  foldOutMessage: () => ignoreHoverCardOutMessage,
})

const foldContactCardClose = (contactId: ContactId) =>
  Update.foldChildStep({
    update: HoverCard.close,
    read: (model: Model) => readContactCard(model, contactId),
    write: (model, nextContactCard) =>
      writeContactCard(model, contactId, nextContactCard),
    toParentMessage: message =>
      Message.GotContactCardMessage({ contactId, message }),
    foldOutMessage: ignoreHoverCardOutMessage,
  })

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    GotContactCardMessage: ({ contactId, message: hoverCardMessage }) =>
      foldContactCard(model, contactId, hoverCardMessage),

    ClickedOpenChat: ({ contactId }) =>
      Update.combine(model, [
        stepModel => ({
          model: modifyFields(stepModel, {
            maybeOpenedChat: () => Option.some(contactId),
          }),
        }),
        foldContactCardClose(contactId),
      ]),
  })

// VIEW

const contactName = (contactId: ContactId): string =>
  Option.match(
    Array.findFirst(CONTACTS, contact => contact.id === contactId),
    { onNone: () => '', onSome: contact => contact.name },
  )

const previewContent = (
  contact: Contact,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [
  h.div(
    [h.Class('flex gap-3')],
    [
      Avatar.view(
        {
          alt: contact.name,
          maybeSrc: Option.none(),
          fallback: [contact.initials],
          size: 'lg',
        },
        h,
      ),
      h.div(
        [h.Class('flex min-w-0 flex-1 flex-col gap-2')],
        [
          h.div(
            [h.Class('flex flex-col')],
            [
              h.span([h.Class('text-sm font-medium')], [contact.name]),
              h.span([h.Class('text-muted-foreground')], [contact.phone]),
            ],
          ),
          h.p([], [`“${contact.lastMessage}”`]),
          h.p([h.Class('text-muted-foreground')], [contact.lastSeen]),
          Button.view(
            {
              onClick: Message.ClickedOpenChat({ contactId: contact.id }),
              size: 'sm',
              className: 'w-fit',
              children: ['Open chat'],
            },
            h,
          ),
        ],
      ),
    ],
  ),
]

const contactHoverCard = (
  model: Model,
  contact: Contact,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(readContactCard(model, contact.id), {
    onNone: () => h.empty,
    onSome: contactCard =>
      h.submodel({
        slotId: contactCard.id,
        model: contactCard,
        view: HoverCard.view,
        viewInputs: {
          anchor: { placement: 'bottom-start' },
          buttonContent: [contact.name],
          buttonClassName: 'h-auto p-0 font-medium',
          toContent: () => previewContent(contact, h),
        },
        toParentMessage: hoverCardMessage =>
          Message.GotContactCardMessage({
            contactId: contact.id,
            message: hoverCardMessage,
          }),
      }),
  })

const contactRow = (
  model: Model,
  contact: Contact,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('li')(
    contact.id,
    [h.Class('flex items-center gap-3')],
    [
      Avatar.view(
        {
          alt: contact.name,
          maybeSrc: Option.none(),
          fallback: [contact.initials],
        },
        h,
      ),
      h.div(
        [h.Class('flex min-w-0 flex-col')],
        [
          contactHoverCard(model, contact, h),
          h.span([h.Class('truncate text-muted-foreground')], [contact.status]),
        ],
      ),
    ],
  )

const lastOpenedChat = (
  maybeOpenedChat: Option.Option<ContactId>,
  h: HtmlBuilder<Message>,
): Html =>
  h.p(
    [h.Id('contact-hover-card-last-opened'), h.Class('text-muted-foreground')],
    [
      Option.match(maybeOpenedChat, {
        onNone: () => 'No chat opened yet.',
        onSome: contactId =>
          `Last opened the chat with ${contactName(contactId)}.`,
      }),
    ],
  )

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full overflow-visible',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Contacts'] }, h),
              Card.description(
                { children: ['Hover or focus a name for a quick look.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'flex flex-col gap-4',
            children: [
              h.ul(
                [h.Class('flex flex-col gap-3')],
                Array.map(CONTACTS, contact => contactRow(model, contact, h)),
              ),
              lastOpenedChat(model.maybeOpenedChat, h),
            ],
          },
          h,
        ),
      ],
    },
    h,
  ),
)
