import { Array, Match, Option, Record, Schema } from 'effect'
import { Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Badge, Button, Card, Listbox } from '@robotina/ui'

// DOMAIN

const ModelName = Schema.Literals([
  'Whisper tiny',
  'Whisper base',
  'SmolLM2 360M',
  'Qwen 2.5 0.5B',
  'Llama 3.2 1B',
  'MiniLM L6',
])
type ModelName = typeof ModelName.Type

const MODEL_DETAILS: Readonly<
  Record<ModelName, Readonly<{ task: string; size: string }>>
> = {
  'Whisper tiny': { task: 'Transcribe voice notes', size: '39 MB' },
  'Whisper base': { task: 'Transcribe voice notes', size: '74 MB' },
  'SmolLM2 360M': { task: 'Summarize chats', size: '230 MB' },
  'Qwen 2.5 0.5B': { task: 'Summarize chats', size: '350 MB' },
  'Llama 3.2 1B': { task: 'Summarize chats', size: '760 MB' },
  'MiniLM L6': { task: 'Search messages', size: '23 MB' },
}

const MODEL_NAMES: ReadonlyArray<ModelName> = ModelName.literals

const Contact = Schema.Literals([
  'Ana Ruiz',
  'Marcos Lima',
  'Sofia Reis',
  'Tomás Vega',
  'Beatriz Costa',
])
type Contact = typeof Contact.Type

const Device = Schema.Literals(['WebGPU', 'WASM'])
type Device = typeof Device.Type

const ListboxId = Schema.Literals([
  'grouped',
  'sizeDefault',
  'sizeSmall',
  'disabled',
  'readOnly',
  'invalid',
  'animated',
  'compose',
])
type ListboxId = typeof ListboxId.Type

const DownloadStatus = defineTaggedUnion({
  Idle: {},
  Queued: { model: ModelName, device: Device },
})
type DownloadStatus = typeof DownloadStatus.Type

const ModelListbox = Listbox.create<ModelName>()
const ContactListbox = Listbox.createMulti<Contact>()
const DeviceListbox = Listbox.create<Device>()

// MODEL

export const Model = Schema.Struct({
  basicListbox: Listbox.Model,
  maybeBasicModel: Schema.Option(ModelName),
  contactListbox: Listbox.Model,
  selectedContacts: Schema.Array(Contact),
  modelListboxes: Schema.Record(Schema.String, Listbox.Model),
  selectedModels: Schema.Record(Schema.String, ModelName),
  deviceListbox: Listbox.Model,
  maybeDevice: Schema.Option(Device),
  downloadStatus: DownloadStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  basicListbox: Listbox.init({ id: 'listbox-basic' }),
  maybeBasicModel: Option.none(),
  contactListbox: Listbox.init({ id: 'listbox-contacts' }),
  selectedContacts: ['Ana Ruiz'],
  modelListboxes: Record.fromEntries(
    Array.map(ListboxId.literals, listboxId => [
      listboxId,
      Listbox.init({
        id: `listbox-${listboxId}`,
        isAnimated: listboxId === 'animated',
      }),
    ]),
  ),
  selectedModels: {
    disabled: 'Whisper tiny',
    readOnly: 'Whisper base',
    compose: 'Whisper base',
  },
  deviceListbox: Listbox.init({ id: 'listbox-device' }),
  maybeDevice: Option.some('WebGPU'),
  downloadStatus: DownloadStatus.Idle(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotBasicListboxMessage: { message: Listbox.Message },
  GotContactListboxMessage: { message: Listbox.Message },
  GotModelListboxMessage: { listboxId: ListboxId, message: Listbox.Message },
  GotDeviceListboxMessage: { message: Listbox.Message },
  ClickedDownload: {},
})
export type Message = typeof Message.Type

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

const foldBasicListbox = Update.foldChild({
  update: ModelListbox.update,
  read: (model: Model) => Option.some(model.basicListbox),
  write: (model, nextBasicListbox) =>
    modifyFields(model, { basicListbox: () => nextBasicListbox }),
  toParentMessage: message => Message.GotBasicListboxMessage({ message }),
  foldOutMessage: Listbox.OutMessage.match<
    Update.Step<Model, Message>,
    Listbox.OutMessage<ModelName>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          maybeBasicModel: () => Option.some(value),
        }),
      }),
  }),
})

const foldContactListbox = Update.foldChild({
  update: ContactListbox.update,
  read: (model: Model) => Option.some(model.contactListbox),
  write: (model, nextContactListbox) =>
    modifyFields(model, { contactListbox: () => nextContactListbox }),
  toParentMessage: message => Message.GotContactListboxMessage({ message }),
  foldOutMessage: Listbox.OutMessage.match<
    Update.Step<Model, Message>,
    Listbox.OutMessage<Contact>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          selectedContacts: selectedContacts =>
            Array.contains(selectedContacts, value)
              ? Array.filter(selectedContacts, contact => contact !== value)
              : Array.append(selectedContacts, value),
        }),
      }),
  }),
})

const foldModelListbox = Update.foldChildAt({
  update: ModelListbox.update,
  readAt: (model: Model, listboxId: ListboxId) =>
    Record.get(model.modelListboxes, listboxId),
  writeAt: (model, listboxId, nextModelListbox) =>
    modifyFields(model, {
      modelListboxes: Record.set(listboxId, nextModelListbox),
    }),
  toParentMessage: (listboxId, message) =>
    Message.GotModelListboxMessage({ listboxId, message }),
  foldOutMessage: listboxId =>
    Listbox.OutMessage.match<
      Update.Step<Model, Message>,
      Listbox.OutMessage<ModelName>
    >({
      Selected:
        ({ value }) =>
        model => ({
          model: modifyFields(model, {
            selectedModels: Record.set(listboxId, value),
          }),
        }),
    }),
})

const foldDeviceListbox = Update.foldChild({
  update: DeviceListbox.update,
  read: (model: Model) => Option.some(model.deviceListbox),
  write: (model, nextDeviceListbox) =>
    modifyFields(model, { deviceListbox: () => nextDeviceListbox }),
  toParentMessage: message => Message.GotDeviceListboxMessage({ message }),
  foldOutMessage: Listbox.OutMessage.match<
    Update.Step<Model, Message>,
    Listbox.OutMessage<Device>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, { maybeDevice: () => Option.some(value) }),
      }),
  }),
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotBasicListboxMessage: ({ message }) => foldBasicListbox(model, message),

    GotContactListboxMessage: ({ message }) =>
      foldContactListbox(model, message),

    GotModelListboxMessage: ({ listboxId, message }) =>
      foldModelListbox(model, listboxId, message),

    GotDeviceListboxMessage: ({ message }) => foldDeviceListbox(model, message),

    ClickedDownload: () => ({
      model: modifyFields(model, {
        downloadStatus: () =>
          Option.match(
            Option.all({
              model: Record.get(model.selectedModels, 'compose'),
              device: model.maybeDevice,
            }),
            {
              onNone: () => DownloadStatus.Idle(),
              onSome: choice => DownloadStatus.Queued(choice),
            },
          ),
      }),
    }),
  })

// VIEW

const FIELD_CLASS_NAME = 'grid w-56 gap-2'

const LABEL_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none'

const ROW_CLASS_NAME = 'flex flex-wrap items-start justify-center gap-4'

const field = (
  label: string,
  listboxId: string,
  listbox: Html,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class(FIELD_CLASS_NAME)],
    [
      h.label(
        [h.For(Listbox.buttonId(listboxId)), h.Class(LABEL_CLASS_NAME)],
        [label],
      ),
      listbox,
    ],
  )

const modelContent = (name: ModelName, h: HtmlBuilder<Message>): Html =>
  h.span(
    [h.Class('flex items-center gap-2')],
    [
      h.span([], [name]),
      h.span([h.Class('text-muted-foreground')], [MODEL_DETAILS[name].size]),
    ],
  )

const maybeSummarizeContacts = (
  contacts: ReadonlyArray<Contact>,
): Option.Option<string> =>
  Array.match(contacts, {
    onEmpty: () => Option.none(),
    onNonEmpty: nonEmptyContacts =>
      Option.some(
        nonEmptyContacts.length === 1
          ? Array.headNonEmpty(nonEmptyContacts)
          : `${nonEmptyContacts.length} contacts`,
      ),
  })

type ModelListboxOptions = Omit<
  Listbox.ViewInputs<ModelName>,
  | 'items'
  | 'maybeSelectedValue'
  | 'itemToContent'
  | 'maybeButtonContent'
  | 'className'
  | 'buttonClassName'
>

const modelListbox = (
  model: Model,
  listboxId: ListboxId,
  options: ModelListboxOptions,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(Record.get(model.modelListboxes, listboxId), {
    onNone: () => h.empty,
    onSome: modelListboxModel =>
      h.submodel({
        slotId: `model-listbox-${listboxId}`,
        model: modelListboxModel,
        view: ModelListbox.view,
        viewInputs: {
          items: MODEL_NAMES,
          maybeSelectedValue: Record.get(model.selectedModels, listboxId),
          itemToContent: name => modelContent(name, h),
          maybeButtonContent: Option.map(
            Record.get(model.selectedModels, listboxId),
            name => h.span([], [name]),
          ),
          className: 'w-full',
          buttonClassName: 'w-full',
          ...options,
        },
        toParentMessage: message =>
          Message.GotModelListboxMessage({ listboxId, message }),
      }),
  })

const basicDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  field(
    'Model',
    model.basicListbox.id,
    h.submodel({
      slotId: 'basic-listbox',
      model: model.basicListbox,
      view: ModelListbox.view,
      viewInputs: {
        items: MODEL_NAMES,
        maybeSelectedValue: model.maybeBasicModel,
        itemToContent: name => modelContent(name, h),
        maybeButtonContent: Option.map(model.maybeBasicModel, name =>
          h.span([], [name]),
        ),
        placeholder: ['Pick a model'],
        className: 'w-full',
        buttonClassName: 'w-full',
      },
      toParentMessage: message => Message.GotBasicListboxMessage({ message }),
    }),
    h,
  )

const groupedDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  field(
    'Model for',
    'listbox-grouped',
    modelListbox(
      model,
      'grouped',
      {
        placeholder: ['Pick a model'],
        itemGroupKey: name => MODEL_DETAILS[name].task,
        groupToHeading: task => h.span([], [task]),
        isItemDisabled: name => name === 'Llama 3.2 1B',
      },
      h,
    ),
    h,
  )

const multipleDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  field(
    'Share with',
    model.contactListbox.id,
    h.submodel({
      slotId: 'contact-listbox',
      model: model.contactListbox,
      view: ContactListbox.view,
      viewInputs: {
        items: Contact.literals,
        selectedValues: model.selectedContacts,
        itemToContent: contact => h.span([], [contact]),
        maybeButtonContent: Option.map(
          maybeSummarizeContacts(model.selectedContacts),
          summary => h.span([], [summary]),
        ),
        placeholder: ['Pick contacts'],
        className: 'w-full',
        buttonClassName: 'w-full',
      },
      toParentMessage: message => Message.GotContactListboxMessage({ message }),
    }),
    h,
  )

const sizesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(ROW_CLASS_NAME)],
    [
      field(
        'Default',
        'listbox-sizeDefault',
        modelListbox(
          model,
          'sizeDefault',
          { placeholder: ['Pick a model'] },
          h,
        ),
        h,
      ),
      field(
        'Small',
        'listbox-sizeSmall',
        modelListbox(
          model,
          'sizeSmall',
          { placeholder: ['Pick a model'], size: 'sm' },
          h,
        ),
        h,
      ),
    ],
  )

const statesDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class(ROW_CLASS_NAME)],
    [
      field(
        'Disabled',
        'listbox-disabled',
        modelListbox(model, 'disabled', { isDisabled: true }, h),
        h,
      ),
      field(
        'Read-only',
        'listbox-readOnly',
        modelListbox(model, 'readOnly', { isReadOnly: true }, h),
        h,
      ),
      field(
        'Invalid',
        'listbox-invalid',
        modelListbox(
          model,
          'invalid',
          { isInvalid: true, placeholder: ['Pick a model'] },
          h,
        ),
        h,
      ),
      field(
        'Animated',
        'listbox-animated',
        modelListbox(model, 'animated', { placeholder: ['Pick a model'] }, h),
        h,
      ),
    ],
  )

const queuedLabel = DownloadStatus.match({
  Idle: () => 'Download',
  Queued: ({ model, device }) => `${model} queued for ${device}`,
})

const composeDemo = (model: Model, h: HtmlBuilder<Message>): Html =>
  Card.view(
    {
      className: 'w-80',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Run it in your browser'] }, h),
              Card.description(
                {
                  children: [
                    'The model downloads once and stays on this device.',
                  ],
                },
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
                'Model',
                'listbox-compose',
                modelListbox(model, 'compose', {}, h),
                h,
              ),
              field(
                'Run on',
                model.deviceListbox.id,
                h.submodel({
                  slotId: 'device-listbox',
                  model: model.deviceListbox,
                  view: DeviceListbox.view,
                  viewInputs: {
                    items: Device.literals,
                    maybeSelectedValue: model.maybeDevice,
                    itemToContent: device => h.span([], [device]),
                    maybeButtonContent: Option.map(model.maybeDevice, device =>
                      h.span([], [device]),
                    ),
                    className: 'w-full',
                    buttonClassName: 'w-full',
                  },
                  toParentMessage: message =>
                    Message.GotDeviceListboxMessage({ message }),
                }),
                h,
              ),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'justify-between gap-2',
            children: [
              Badge.view(
                {
                  variant: 'secondary',
                  children: [
                    Option.match(Record.get(model.selectedModels, 'compose'), {
                      onNone: () => 'No model',
                      onSome: name => MODEL_DETAILS[name].size,
                    }),
                  ],
                },
                h,
              ),
              Button.view(
                {
                  onClick: Message.ClickedDownload(),
                  children: [queuedLabel(model.downloadStatus)],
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
    [`There is no "${demo}" demo for Listbox.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(model, h)),
      Match.when('grouped', () => groupedDemo(model, h)),
      Match.when('multiple', () => multipleDemo(model, h)),
      Match.when('sizes', () => sizesDemo(model, h)),
      Match.when('states', () => statesDemo(model, h)),
      Match.when('compose', () => composeDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
