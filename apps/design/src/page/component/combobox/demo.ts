import { Array, Match, Option, Record, Schema, String } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Badge, Button, Card, Combobox } from '@robotina/ui'

// DOMAIN

const Contact = Schema.Literals([
  'Ana Ruiz',
  'Beatriz Costa',
  'Diego Ferrer',
  'Lucía Mora',
  'Marcos Lima',
  'Pablo Núñez',
  'Sofia Reis',
  'Tomás Vega',
])
type Contact = typeof Contact.Type

const CONTACTS: ReadonlyArray<Contact> = Contact.literals

const CONTACT_GROUPS: Readonly<Record<Contact, string>> = {
  'Ana Ruiz': 'Family',
  'Beatriz Costa': 'Book club',
  'Diego Ferrer': 'Work',
  'Lucía Mora': 'Family',
  'Marcos Lima': 'Work',
  'Pablo Núñez': 'Book club',
  'Sofia Reis': 'Work',
  'Tomás Vega': 'Family',
}

const StateId = Schema.Literals(['disabled', 'readOnly', 'invalid', 'animated'])
type StateId = typeof StateId.Type

const GroupStatus = defineTaggedUnion({
  Drafting: {},
  Created: { members: Schema.Array(Contact) },
})
type GroupStatus = typeof GroupStatus.Type

const ContactCombobox = Combobox.create<Contact>()
const MemberCombobox = Combobox.createMulti<Contact>()

const filterContacts = (inputValue: string): ReadonlyArray<Contact> =>
  String.isEmpty(inputValue)
    ? CONTACTS
    : Array.filter(CONTACTS, contact =>
        String.includes(String.toLowerCase(inputValue))(
          String.toLowerCase(contact),
        ),
      )

// MODEL

export const Model = Schema.Struct({
  basicCombobox: Combobox.Model,
  maybeBasicContact: Schema.Option(Contact),
  multipleCombobox: Combobox.Model,
  selectedContacts: Schema.Array(Contact),
  stateComboboxes: Schema.Record(Schema.String, Combobox.Model),
  stateContacts: Schema.Record(Schema.String, Contact),
  memberCombobox: Combobox.Model,
  members: Schema.Array(Contact),
  groupStatus: GroupStatus,
})
export type Model = typeof Model.Type

const seedSelection = (comboboxModel: Combobox.Model, contact: Contact) =>
  ContactCombobox.selectItem(comboboxModel, contact, contact).model

export const init = (): Model => ({
  basicCombobox: Combobox.init({ id: 'combobox-basic' }),
  maybeBasicContact: Option.none(),
  multipleCombobox: Combobox.init({ id: 'combobox-multiple' }),
  selectedContacts: [],
  stateComboboxes: {
    disabled: seedSelection(
      Combobox.init({ id: 'combobox-disabled' }),
      'Ana Ruiz',
    ),
    readOnly: seedSelection(
      Combobox.init({ id: 'combobox-readOnly' }),
      'Marcos Lima',
    ),
    invalid: Combobox.init({ id: 'combobox-invalid' }),
    animated: Combobox.init({ id: 'combobox-animated', isAnimated: true }),
  },
  stateContacts: { disabled: 'Ana Ruiz', readOnly: 'Marcos Lima' },
  memberCombobox: Combobox.init({ id: 'combobox-members' }),
  members: ['Sofia Reis'],
  groupStatus: GroupStatus.Drafting(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotBasicComboboxMessage: { message: Combobox.Message },
  GotMultipleComboboxMessage: { message: Combobox.Message },
  GotStateComboboxMessage: { stateId: StateId, message: Combobox.Message },
  GotMemberComboboxMessage: { message: Combobox.Message },
  ClickedCreateGroup: {},
})
export type Message = typeof Message.Type

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

const toggleContact =
  (contact: Contact) =>
  (contacts: ReadonlyArray<Contact>): ReadonlyArray<Contact> =>
    Array.contains(contacts, contact)
      ? Array.filter(contacts, selected => selected !== contact)
      : Array.append(contacts, contact)

const foldBasicCombobox = Update.foldChild({
  update: ContactCombobox.update,
  read: (model: Model) => Option.some(model.basicCombobox),
  write: (model, nextBasicCombobox) =>
    modifyFields(model, { basicCombobox: () => nextBasicCombobox }),
  toParentMessage: message => Message.GotBasicComboboxMessage({ message }),
  foldOutMessage: Combobox.OutMessage.match<
    Update.Step<Model, Message>,
    Combobox.OutMessage<Contact>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          maybeBasicContact: () => Option.some(value),
        }),
      }),
    ClearedSelection: () => model => ({
      model: modifyFields(model, { maybeBasicContact: () => Option.none() }),
    }),
  }),
})

const foldMultipleCombobox = Update.foldChild({
  update: MemberCombobox.update,
  read: (model: Model) => Option.some(model.multipleCombobox),
  write: (model, nextMultipleCombobox) =>
    modifyFields(model, { multipleCombobox: () => nextMultipleCombobox }),
  toParentMessage: message => Message.GotMultipleComboboxMessage({ message }),
  foldOutMessage: Combobox.OutMessage.match<
    Update.Step<Model, Message>,
    Combobox.OutMessage<Contact>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          selectedContacts: toggleContact(value),
        }),
      }),
    ClearedSelection: () => model => ({ model }),
  }),
})

const foldStateCombobox = Update.foldChildAt({
  update: ContactCombobox.update,
  readAt: (model: Model, stateId: StateId) =>
    Record.get(model.stateComboboxes, stateId),
  writeAt: (model, stateId, nextStateCombobox) =>
    modifyFields(model, {
      stateComboboxes: Record.set(stateId, nextStateCombobox),
    }),
  toParentMessage: (stateId, message) =>
    Message.GotStateComboboxMessage({ stateId, message }),
  foldOutMessage: stateId =>
    Combobox.OutMessage.match<
      Update.Step<Model, Message>,
      Combobox.OutMessage<Contact>
    >({
      Selected:
        ({ value }) =>
        model => ({
          model: modifyFields(model, {
            stateContacts: Record.set(stateId, value),
          }),
        }),
      ClearedSelection: () => model => ({
        model: modifyFields(model, {
          stateContacts: Record.remove(stateId),
        }),
      }),
    }),
})

const foldMemberCombobox = Update.foldChild({
  update: MemberCombobox.update,
  read: (model: Model) => Option.some(model.memberCombobox),
  write: (model, nextMemberCombobox) =>
    modifyFields(model, { memberCombobox: () => nextMemberCombobox }),
  toParentMessage: message => Message.GotMemberComboboxMessage({ message }),
  foldOutMessage: Combobox.OutMessage.match<
    Update.Step<Model, Message>,
    Combobox.OutMessage<Contact>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          members: toggleContact(value),
          groupStatus: () => GroupStatus.Drafting(),
        }),
      }),
    ClearedSelection: () => model => ({ model }),
  }),
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotBasicComboboxMessage: ({ message }) => foldBasicCombobox(model, message),

    GotMultipleComboboxMessage: ({ message }) =>
      foldMultipleCombobox(model, message),

    GotStateComboboxMessage: ({ stateId, message }) =>
      foldStateCombobox(model, stateId, message),

    GotMemberComboboxMessage: ({ message }) =>
      foldMemberCombobox(model, message),

    ClickedCreateGroup: () => ({
      model: modifyFields(model, {
        groupStatus: () => GroupStatus.Created({ members: model.members }),
      }),
    }),
  })

// VIEW

const FIELD_CLASS_NAME = 'grid w-64 gap-2'

const LABEL_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none'

const ROW_CLASS_NAME = 'flex flex-wrap items-start justify-center gap-4'

const field = (
  label: string,
  comboboxId: string,
  combobox: Html,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(FIELD_CLASS_NAME)],
    [
      h.label(
        [h.For(Combobox.inputId(comboboxId)), h.Class(LABEL_CLASS_NAME)],
        [label],
      ),
      combobox,
    ],
  )

const contactContent = (contact: Contact, h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Class('flex items-center gap-2')],
    [
      h.span([], [contact]),
      h.span([h.Class('text-muted-foreground')], [CONTACT_GROUPS[contact]]),
    ],
  )

const chips = (
  contacts: ReadonlyArray<Contact>,
  h: HtmlBuilder<Message>,
): Html =>
  h.ul(
    [h.Class('flex flex-wrap gap-1')],
    Array.map(contacts, contact =>
      h.keyed('li')(
        contact,
        [],
        [Badge.view({ variant: 'secondary', children: [contact] }, h)],
      ),
    ),
  )

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  field(
    'Send to',
    model.basicCombobox.id,
    h.submodel({
      slotId: 'basic-combobox',
      model: model.basicCombobox,
      view: ContactCombobox.view,
      viewInputs: {
        items: filterContacts(model.basicCombobox.inputValue),
        maybeSelectedValue: model.maybeBasicContact,
        restingInputValue: Option.getOrElse(model.maybeBasicContact, () => ''),
        itemToContent: contact => contactContent(contact, h),
        itemToValue: contact => contact,
        itemToDisplayText: contact => contact,
        inputPlaceholder: 'Search contacts',
        emptyContent: ['No contacts found.'],
      },
      toParentMessage: message => Message.GotBasicComboboxMessage({ message }),
    }),
    h,
  )

const multipleDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid w-64 gap-2')],
    [
      field(
        'Add people',
        model.multipleCombobox.id,
        h.submodel({
          slotId: 'multiple-combobox',
          model: model.multipleCombobox,
          view: MemberCombobox.view,
          viewInputs: {
            items: filterContacts(model.multipleCombobox.inputValue),
            selectedValues: model.selectedContacts,
            restingInputValue: '',
            itemToContent: contact => contactContent(contact, h),
            itemToValue: contact => contact,
            itemToDisplayText: contact => contact,
            inputPlaceholder: 'Search contacts',
            emptyContent: ['No contacts found.'],
          },
          toParentMessage: message =>
            Message.GotMultipleComboboxMessage({ message }),
        }),
        h,
      ),
      chips(model.selectedContacts, h),
    ],
  )

type StateComboboxOptions = Omit<
  Combobox.ViewInputs<Contact>,
  | 'maybeSelectedValue'
  | 'restingInputValue'
  | 'itemToContent'
  | 'itemToValue'
  | 'itemToDisplayText'
>

const stateCombobox = (
  model: Model,
  stateId: StateId,
  label: string,
  options: Partial<StateComboboxOptions>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(Record.get(model.stateComboboxes, stateId), {
    onNone: () => h.empty,
    onSome: stateComboboxModel =>
      field(
        label,
        stateComboboxModel.id,
        h.submodel({
          slotId: `state-combobox-${stateId}`,
          model: stateComboboxModel,
          view: ContactCombobox.view,
          viewInputs: {
            items: filterContacts(stateComboboxModel.inputValue),
            maybeSelectedValue: Record.get(model.stateContacts, stateId),
            restingInputValue: Option.getOrElse(
              Record.get(model.stateContacts, stateId),
              () => '',
            ),
            itemToContent: contact => contactContent(contact, h),
            itemToValue: contact => contact,
            itemToDisplayText: contact => contact,
            inputPlaceholder: 'Search contacts',
            emptyContent: ['No contacts found.'],
            ...options,
          },
          toParentMessage: message =>
            Message.GotStateComboboxMessage({ stateId, message }),
        }),
        h,
      ),
  })

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(ROW_CLASS_NAME)],
    [
      stateCombobox(model, 'disabled', 'Disabled', { isDisabled: true }, h),
      stateCombobox(
        model,
        'readOnly',
        'Read-only',
        { isReadOnly: true, items: CONTACTS },
        h,
      ),
      stateCombobox(model, 'invalid', 'Invalid', { isInvalid: true }, h),
      stateCombobox(model, 'animated', 'Animated', {}, h),
    ],
  )

const createGroupLabel = GroupStatus.match({
  Drafting: () => 'Create group',
  Created: ({ members }) => `Created with ${members.length} people`,
})

const composeDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-80',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['New group'] }, h),
              Card.description(
                { children: ['Everyone you add can read the conversation.'] },
                h,
              ),
            ],
          },
          h,
        ),
        Card.content(
          {
            className: 'grid gap-3',
            children: [
              field(
                'Members',
                model.memberCombobox.id,
                h.submodel({
                  slotId: 'member-combobox',
                  model: model.memberCombobox,
                  view: MemberCombobox.view,
                  viewInputs: {
                    items: filterContacts(model.memberCombobox.inputValue),
                    selectedValues: model.members,
                    restingInputValue: '',
                    itemToContent: contact => contactContent(contact, h),
                    itemToValue: contact => contact,
                    itemToDisplayText: contact => contact,
                    inputPlaceholder: 'Search contacts',
                    emptyContent: ['No contacts found.'],
                  },
                  toParentMessage: message =>
                    Message.GotMemberComboboxMessage({ message }),
                }),
                h,
              ),
              chips(model.members, h),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'justify-end',
            children: [
              Button.view(
                {
                  onClick: Message.ClickedCreateGroup(),
                  isDisabled: Array.isReadonlyArrayEmpty(model.members),
                  children: [createGroupLabel(model.groupStatus)],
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

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Combobox.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('multiple', () => multipleDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('compose', () => composeDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
