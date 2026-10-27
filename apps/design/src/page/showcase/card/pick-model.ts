import { Array, Duration, Effect, Option, Schema, String } from 'effect'
import { Command, Submodel, Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { defineTaggedUnion } from 'foldkit/schema'
import { modifyFields } from 'foldkit/struct'

import { Badge, Button, Card, Combobox, Spinner } from '@robotina/ui'

// DOMAIN

const ModelName = Schema.Literals([
  'SmolLM2 360M',
  'LFM2 350M',
  'Qwen3 0.6B',
  'Gemma 3n E2B',
  'Gemma 4 E2B',
])
type ModelName = typeof ModelName.Type

type ModelSpec = Readonly<{
  parameters: string
  downloadMegabytes: number
  memoryMegabytes: number
}>

const MODEL_SPECS: Readonly<Record<ModelName, ModelSpec>> = {
  'SmolLM2 360M': {
    parameters: '360M',
    downloadMegabytes: 270,
    memoryMegabytes: 520,
  },
  'LFM2 350M': {
    parameters: '350M',
    downloadMegabytes: 310,
    memoryMegabytes: 580,
  },
  'Qwen3 0.6B': {
    parameters: '0.6B',
    downloadMegabytes: 480,
    memoryMegabytes: 900,
  },
  'Gemma 3n E2B': {
    parameters: '2B',
    downloadMegabytes: 1900,
    memoryMegabytes: 3100,
  },
  'Gemma 4 E2B': {
    parameters: '2B',
    downloadMegabytes: 2100,
    memoryMegabytes: 3400,
  },
}

const MODELS: ReadonlyArray<ModelName> = ModelName.literals

const RECOMMENDED_MODEL: ModelName = 'Qwen3 0.6B'

const BACKEND = 'WebGPU'

const LOAD_DURATION = Duration.seconds(2)

const LoadStatus = defineTaggedUnion({
  Idle: {},
  Loading: {},
  Ready: {},
})
type LoadStatus = typeof LoadStatus.Type

const ModelCombobox = Combobox.create<ModelName>()

const filterModels = (inputValue: string): ReadonlyArray<ModelName> =>
  String.isEmpty(inputValue)
    ? MODELS
    : Array.filter(MODELS, name =>
        String.includes(String.toLowerCase(inputValue))(
          String.toLowerCase(name),
        ),
      )

const formatMegabytes = (megabytes: number): string =>
  megabytes >= 1000 ? `${(megabytes / 1000).toFixed(1)} GB` : `${megabytes} MB`

// MODEL

export const Model = Schema.Struct({
  modelCombobox: Combobox.Model,
  maybeChosenModel: Schema.Option(ModelName),
  loadStatus: LoadStatus,
})
export type Model = typeof Model.Type

export const init = (): Model => ({
  modelCombobox: Combobox.init({ id: 'pick-model', isAnimated: true }),
  maybeChosenModel: Option.none(),
  loadStatus: LoadStatus.Idle(),
})

// MESSAGE

export const Message = defineMessageUnion({
  GotModelComboboxMessage: { message: Combobox.Message },
  ClickedLoadModel: {},
  CompletedWaitForModelLoad: {},
})
export type Message = typeof Message.Type

// COMMAND

export const WaitForModelLoad = Command.define('WaitForModelLoad', {
  messages: [Message.CompletedWaitForModelLoad],
  execute: Effect.sleep(LOAD_DURATION).pipe(
    Effect.as(Message.CompletedWaitForModelLoad()),
  ),
})

// UPDATE

type UpdateReturn = Update.Return<Model, Message>

const foldModelCombobox = Update.foldChild({
  update: ModelCombobox.update,
  read: (model: Model) => Option.some(model.modelCombobox),
  write: (model, nextModelCombobox) =>
    modifyFields(model, { modelCombobox: () => nextModelCombobox }),
  toParentMessage: message => Message.GotModelComboboxMessage({ message }),
  foldOutMessage: Combobox.OutMessage.match<
    Update.Step<Model, Message>,
    Combobox.OutMessage<ModelName>
  >({
    Selected:
      ({ value }) =>
      model => ({
        model: modifyFields(model, {
          maybeChosenModel: () => Option.some(value),
          loadStatus: () => LoadStatus.Idle(),
        }),
      }),
    ClearedSelection: () => model => ({
      model: modifyFields(model, {
        maybeChosenModel: () => Option.none(),
        loadStatus: () => LoadStatus.Idle(),
      }),
    }),
  }),
})

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    GotModelComboboxMessage: ({ message: comboboxMessage }) =>
      foldModelCombobox(model, comboboxMessage),

    ClickedLoadModel: () =>
      LoadStatus.matchOrElse<UpdateReturn>(
        model.loadStatus,
        { Loading: () => ({ model }) },
        () =>
          Option.match(model.maybeChosenModel, {
            onNone: () => ({ model }),
            onSome: () => ({
              model: modifyFields(model, {
                loadStatus: () => LoadStatus.Loading(),
              }),
              commands: [WaitForModelLoad()],
            }),
          }),
      ),

    CompletedWaitForModelLoad: () => ({
      model: modifyFields(model, { loadStatus: () => LoadStatus.Ready() }),
    }),
  })

// VIEW

const LABEL_CLASS_NAME =
  'flex items-center gap-2 text-xs/relaxed leading-none font-medium select-none'

const modelContent = (name: ModelName, h: HtmlBuilder<Message>): Html => {
  const { parameters, downloadMegabytes } = MODEL_SPECS[name]

  return h.span(
    [h.Class('flex items-center gap-2')],
    [
      h.span([], [name]),
      h.span(
        [h.Class('text-muted-foreground')],
        [`${parameters} · ${formatMegabytes(downloadMegabytes)}`],
      ),
      name === RECOMMENDED_MODEL
        ? Badge.view({ variant: 'secondary', children: ['Recommended'] }, h)
        : h.empty,
    ],
  )
}

const modelPicker = (model: Model, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('grid gap-2')],
    [
      h.label(
        [
          h.For(Combobox.inputId(model.modelCombobox.id)),
          h.Class(LABEL_CLASS_NAME),
        ],
        ['Model'],
      ),
      h.submodel({
        slotId: 'pick-model-combobox',
        model: model.modelCombobox,
        view: ModelCombobox.view,
        viewInputs: {
          items: filterModels(model.modelCombobox.inputValue),
          maybeSelectedValue: model.maybeChosenModel,
          restingInputValue: Option.getOrElse(model.maybeChosenModel, () => ''),
          itemToContent: name => modelContent(name, h),
          itemToValue: name => name,
          itemToDisplayText: name => name,
          itemClassName: 'pr-8',
          inputPlaceholder: 'Search models',
          emptyContent: ['No models match.'],
          isDisabled: LoadStatus.guards.Loading(model.loadStatus),
        },
        toParentMessage: message =>
          Message.GotModelComboboxMessage({ message }),
      }),
    ],
  )

const summaryRow = (
  label: string,
  value: string,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex items-center justify-between gap-2')],
    [
      h.dt([h.Class('text-muted-foreground')], [label]),
      h.dd([h.Class('font-medium')], [value]),
    ],
  )

const summary = (
  maybeChosenModel: Option.Option<ModelName>,
  h: HtmlBuilder<Message>,
): Html =>
  Option.match(maybeChosenModel, {
    onNone: () =>
      h.p(
        [
          h.Id('pick-model-summary'),
          h.Class('rounded-md bg-muted/50 px-3 py-2 text-muted-foreground'),
        ],
        ['Choose a model to see what it needs.'],
      ),
    onSome: name =>
      h.dl(
        [
          h.Id('pick-model-summary'),
          h.Class('flex flex-col gap-1 rounded-md bg-muted/50 px-3 py-2'),
        ],
        [
          summaryRow('Backend', BACKEND, h),
          summaryRow(
            'Memory needed',
            formatMegabytes(MODEL_SPECS[name].memoryMegabytes),
            h,
          ),
        ],
      ),
  })

const loadButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  LoadStatus.match<Html>(model.loadStatus, {
    Idle: () => enabledLoadButton(model, h),
    Loading: () =>
      Button.view(
        {
          isDisabled: true,
          children: [
            Spinner.view({ label: 'Loading the model' }, h),
            'Loading…',
          ],
        },
        h,
      ),
    Ready: () => enabledLoadButton(model, h),
  })

const enabledLoadButton = (model: Model, h: HtmlBuilder<Message>): Html =>
  Button.view(
    {
      onClick: Message.ClickedLoadModel(),
      isDisabled: Option.isNone(model.maybeChosenModel),
      children: ['Load model'],
    },
    h,
  )

const statusBadge = (loadStatus: LoadStatus, h: HtmlBuilder<Message>): Html =>
  LoadStatus.match<Html>(loadStatus, {
    Idle: () => h.empty,
    Loading: () => h.empty,
    Ready: () => Badge.view({ children: ['Ready'] }, h),
  })

export const view = Submodel.defineView<Model, Message>((model, h) =>
  Card.view(
    {
      className: 'w-full',
      children: [
        Card.header(
          {
            children: [
              Card.title({ children: ['Pick a model'] }, h),
              Card.description(
                { children: ['Runs in this browser, on your own device.'] },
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
              modelPicker(model, h),
              summary(model.maybeChosenModel, h),
            ],
          },
          h,
        ),
        Card.footer(
          {
            className: 'gap-2',
            children: [loadButton(model, h), statusBadge(model.loadStatus, h)],
          },
          h,
        ),
      ],
    },
    h,
  ),
)
