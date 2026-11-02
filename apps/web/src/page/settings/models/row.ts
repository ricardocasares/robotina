import { Array, Match, Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import {
  Badge,
  Button,
  Icon,
  Item,
  Progress,
  Skeleton,
  Spinner,
} from '@robotina/ui'

import { formatBytes } from '../../../domain/bytes'
import { type Connectivity, isOnline } from '../../../domain/connectivity'
import {
  DownloadState,
  cachedBytes,
  loadedBytes,
  progress,
  totalBytes,
} from '../../../domain/downloadState'
import {
  type Capability,
  type ModelEntry,
  type ModelKind,
  capabilityLabel,
} from '../../../domain/modelCatalogue'

/**
 * One model of the catalogue as a list row: what it is (name, publisher,
 * parameters, size, description, capabilities) and, on the right or under it,
 * what the person can do with it in the state the browser holds it in.
 *
 * The row knows nothing of the page's Messages: the page hands in the three
 * it can raise (`onDownload`, `onCancel`, `onRemove`), so the same row view
 * serves any parent.
 */

export type RowInputs<Message> = Readonly<{
  entry: ModelEntry
  state: DownloadState
  connectivity: Connectivity
  onDownload: Message
  onCancel: Message
  onRemove: Message
}>

const META_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const CAPABILITIES_CLASS_NAME = 'flex flex-wrap gap-1 pt-0.5'

const HINT_CLASS_NAME = 'text-muted-foreground'

const FAILURE_CLASS_NAME = 'flex items-center gap-1.5 text-destructive'

const BUSY_CLASS_NAME = 'flex items-center gap-2 text-muted-foreground'

const ACTIONS_CLASS_NAME = 'min-h-7 max-sm:basis-full max-sm:justify-end'

const PROGRESS_CLASS_NAME = 'h-7 w-52 justify-center gap-1'

const PROGRESS_VALUE_CLASS_NAME = 'inline-flex items-center gap-1.5'

const kindIcon = (kind: ModelKind): Html =>
  Match.value(kind).pipe(
    Match.withReturnType<Html>(),
    Match.when('language', () => Icon.messageSquare('')),
    Match.when('decision', () => Icon.scale('')),
    Match.exhaustive,
  )

const sizeOf = (entry: ModelEntry, state: DownloadState): string =>
  formatBytes(Option.getOrElse(cachedBytes(state), () => entry.downloadBytes))

const metaOf = (entry: ModelEntry, state: DownloadState): string =>
  `${entry.publisher} · ${entry.parameters} · ${sizeOf(entry, state)}`

const capabilityBadge = <Message>(
  capability: Capability,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('span')(
    capability,
    [h.Class('inline-flex')],
    [
      Badge.view(
        { variant: 'outline', children: [capabilityLabel(capability)] },
        h,
      ),
    ],
  )

const progressBar = <Message>(
  { entry, state, onCancel }: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const files = state._tag === 'Downloading' ? state.files : {}
  const summary = `${formatBytes(loadedBytes(files))} of ${formatBytes(totalBytes(files))}`
  const cancel = Button.view(
    { variant: 'link', size: 'xs', onClick: onCancel, children: ['Cancel'] },
    h,
  )
  const valueLabel = (value: string): ReadonlyArray<Html> => [
    h.span(
      [h.Class(PROGRESS_VALUE_CLASS_NAME)],
      [value, h.span([h.AriaHidden(true)], ['·']), cancel],
    ),
  ]
  const config = {
    id: `download-${entry.id}`,
    ariaLabel: `Downloading ${entry.name}`,
    className: PROGRESS_CLASS_NAME,
  }

  return Option.match(progress(state), {
    onNone: () =>
      Progress.view({ ...config, valueLabel: valueLabel('Starting…') }, h),
    onSome: ratio =>
      Progress.view(
        {
          ...config,
          value: Math.round(ratio * 100),
          valueText: summary,
          valueLabel: valueLabel(summary),
        },
        h,
      ),
  })
}

const downloadButton = <Message>(
  { entry, connectivity, onDownload }: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  Button.view(
    {
      variant: 'outline',
      onClick: onDownload,
      isDisabled: !isOnline(connectivity),
      children: [
        Icon.download(''),
        `Download · ${formatBytes(entry.downloadBytes)}`,
      ],
    },
    h,
  )

const actions = <Message>(
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  DownloadState.match<ReadonlyArray<Html>>(inputs.state, {
    Unknown: () => [Skeleton.view({ className: 'h-7 w-28' }, h)],
    NotDownloaded: () => [downloadButton(inputs, h)],
    Downloading: () => [progressBar(inputs, h)],
    Downloaded: () => [
      Button.view(
        {
          variant: 'destructive',
          onClick: inputs.onRemove,
          children: [Icon.trash(''), 'Remove'],
        },
        h,
      ),
    ],
    Removing: () => [
      h.span(
        [h.Class(BUSY_CLASS_NAME)],
        [
          Spinner.view(
            { size: 'sm', label: `Removing ${inputs.entry.name}` },
            h,
          ),
          'Removing…',
        ],
      ),
    ],
    Failed: () => [
      Button.view(
        {
          variant: 'outline',
          onClick: inputs.onDownload,
          children: [Icon.refreshCw(''), 'Retry'],
        },
        h,
      ),
    ],
  })

const footerLine = <Message>(
  children: ReadonlyArray<Html | string>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> => [Item.footer({ children }, h)]

const footer = <Message>(
  { state, connectivity }: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): ReadonlyArray<Html> =>
  DownloadState.match<ReadonlyArray<Html>>(state, {
    Unknown: () => [],
    NotDownloaded: () =>
      isOnline(connectivity)
        ? []
        : footerLine(
            [
              h.p(
                [h.Class(HINT_CLASS_NAME)],
                ['Connect to the internet to download.'],
              ),
            ],
            h,
          ),
    Downloading: () => [],
    Downloaded: () => [],
    Removing: () => [],
    Failed: ({ reason }) =>
      footerLine(
        [
          h.p(
            [h.Class(FAILURE_CLASS_NAME)],
            [Icon.triangleAlert('size-3.5 shrink-0'), reason],
          ),
        ],
        h,
      ),
  })

export const view = <Message>(
  inputs: RowInputs<Message>,
  h: HtmlBuilder<Message>,
): Html => {
  const { entry, state } = inputs

  return Item.view(
    {
      key: entry.id,
      variant: 'outline',
      isListItem: true,
      children: [
        Item.media({ variant: 'icon', children: [kindIcon(entry.kind)] }, h),
        Item.content(
          {
            children: [
              Item.title({ children: [entry.name] }, h),
              h.p([h.Class(META_CLASS_NAME)], [metaOf(entry, state)]),
              Item.description({ children: [entry.description] }, h),
              h.div(
                [h.Class(CAPABILITIES_CLASS_NAME)],
                Array.map(entry.capabilities, capability =>
                  capabilityBadge(capability, h),
                ),
              ),
            ],
          },
          h,
        ),
        Item.actions(
          { className: ACTIONS_CLASS_NAME, children: actions(inputs, h) },
          h,
        ),
        ...footer(inputs, h),
      ],
    },
    h,
  )
}
