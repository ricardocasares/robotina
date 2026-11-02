import { Array, Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { Protocol, TransformersError } from '@robotina/ai-transformers'

import {
  DownloadState,
  applyProgressEvent,
  cachedBytes,
  fromCacheCheck,
  isAvailableOffline,
  isBusy,
  loadedBytes,
  progress,
  totalBytes,
} from './downloadState'

const MODEL = 'org/model'

const CONFIG = 'config.json'
const WEIGHTS = 'onnx/model.onnx'

const fileInitiate = (file: string): Protocol.ProgressEvent => ({
  _tag: 'FileInitiate',
  modelId: MODEL,
  file,
})

const fileDownload = (file: string): Protocol.ProgressEvent => ({
  _tag: 'FileDownload',
  modelId: MODEL,
  file,
})

const fileProgress = (
  file: string,
  loaded: number,
  total: number,
): Protocol.ProgressEvent => ({
  _tag: 'FileProgress',
  modelId: MODEL,
  file,
  loaded,
  total,
})

const fileDone = (file: string): Protocol.ProgressEvent => ({
  _tag: 'FileDone',
  modelId: MODEL,
  file,
})

const modelProgress = (
  files: Readonly<Record<string, Protocol.FileProgress>>,
): Protocol.ProgressEvent => ({
  _tag: 'ModelProgress',
  modelId: MODEL,
  loaded: 0,
  total: 0,
  files,
})

const INFO: Protocol.ModelInfo = {
  modelId: MODEL,
  task: 'text-generation',
  modelType: 'test',
  architecture: 'causal-lm',
  modalities: { image: false, audio: false },
  chatTemplate: true,
  toolsInChatTemplate: false,
  device: 'wasm',
  dtype: 'q4f16',
}

const modelReady: Protocol.ProgressEvent = {
  _tag: 'ModelReady',
  modelId: MODEL,
  info: INFO,
}

const FAILURE = new TransformersError({
  reason: 'Download',
  modelId: MODEL,
  detail: 'connection reset',
})

const modelFailed: Protocol.ProgressEvent = {
  _tag: 'ModelFailed',
  modelId: MODEL,
  error: FAILURE,
}

const downloading = (
  files: Readonly<Record<string, Protocol.FileProgress>>,
): DownloadState => DownloadState.Downloading({ files })

const applyAll = (
  state: DownloadState,
  events: ReadonlyArray<Protocol.ProgressEvent>,
): DownloadState => Array.reduce(events, state, applyProgressEvent)

const NOT_DOWNLOADING: Array<[string, DownloadState]> = [
  ['Unknown', DownloadState.Unknown()],
  ['NotDownloaded', DownloadState.NotDownloaded()],
  ['Downloaded', DownloadState.Downloaded({ bytes: 273_000_000 })],
  ['Failed', DownloadState.Failed({ reason: 'earlier failure' })],
  ['Removing', DownloadState.Removing()],
]

const NOT_CACHED: Array<[string, DownloadState]> = [
  ...Array.filter(NOT_DOWNLOADING, ([tag]) => tag !== 'Downloaded'),
  ['Downloading', downloading({ [CONFIG]: { loaded: 5, total: 10 } })],
]

const FILE_ANNOUNCEMENTS: Array<
  [string, (file: string) => Protocol.ProgressEvent]
> = [
  ['FileInitiate', fileInitiate],
  ['FileDownload', fileDownload],
]

describe('fromCacheCheck', () => {
  test('a cached model is Downloaded with the size the cache reports', () => {
    expect(fromCacheCheck(true, 273_000_000)).toStrictEqual(
      DownloadState.Downloaded({ bytes: 273_000_000 }),
    )
  })

  test('a model that is not cached is NotDownloaded, whatever size comes with it', () => {
    expect(fromCacheCheck(false, 0)).toStrictEqual(
      DownloadState.NotDownloaded(),
    )
    expect(fromCacheCheck(false, 4_096)).toStrictEqual(
      DownloadState.NotDownloaded(),
    )
  })

  test('a cached model with nothing measured is Downloaded with zero bytes', () => {
    expect(fromCacheCheck(true, 0)).toStrictEqual(
      DownloadState.Downloaded({ bytes: 0 }),
    )
  })
})

describe('loadedBytes and totalBytes', () => {
  test('no files add up to zero', () => {
    expect(loadedBytes({})).toBe(0)
    expect(totalBytes({})).toBe(0)
  })

  test('one file reports its own figures', () => {
    const files = { [CONFIG]: { loaded: 30, total: 100 } }
    expect(loadedBytes(files)).toBe(30)
    expect(totalBytes(files)).toBe(100)
  })

  test('several files are summed', () => {
    const files = {
      [CONFIG]: { loaded: 100, total: 100 },
      [WEIGHTS]: { loaded: 400, total: 900 },
      'tokenizer.json': { loaded: 0, total: 50 },
    }
    expect(loadedBytes(files)).toBe(500)
    expect(totalBytes(files)).toBe(1_050)
  })
})

describe('applyProgressEvent', () => {
  describe('FileInitiate and FileDownload', () => {
    test.each(FILE_ANNOUNCEMENTS)(
      '%s adds a zero entry for a file it has not seen',
      (_, event) => {
        expect(
          applyProgressEvent(downloading({}), event(CONFIG)),
        ).toStrictEqual(downloading({ [CONFIG]: { loaded: 0, total: 0 } }))
      },
    )

    test.each(FILE_ANNOUNCEMENTS)(
      '%s keeps the figures of a file it has already seen',
      (_, event) => {
        const state = downloading({
          [CONFIG]: { loaded: 40, total: 100 },
          [WEIGHTS]: { loaded: 0, total: 900 },
        })
        expect(applyProgressEvent(state, event(CONFIG))).toStrictEqual(state)
      },
    )

    test('a file announced after another one is added next to it', () => {
      const state = downloading({ [CONFIG]: { loaded: 40, total: 100 } })
      expect(applyProgressEvent(state, fileInitiate(WEIGHTS))).toStrictEqual(
        downloading({
          [CONFIG]: { loaded: 40, total: 100 },
          [WEIGHTS]: { loaded: 0, total: 0 },
        }),
      )
    })
  })

  describe('FileProgress', () => {
    test('sets the loaded and total bytes of the file', () => {
      expect(
        applyProgressEvent(downloading({}), fileProgress(WEIGHTS, 400, 900)),
      ).toStrictEqual(downloading({ [WEIGHTS]: { loaded: 400, total: 900 } }))
    })

    test('replaces the earlier figures of the same file', () => {
      const state = downloading({ [WEIGHTS]: { loaded: 400, total: 900 } })
      expect(
        applyProgressEvent(state, fileProgress(WEIGHTS, 700, 900)),
      ).toStrictEqual(downloading({ [WEIGHTS]: { loaded: 700, total: 900 } }))
    })

    test('leaves the other files alone', () => {
      const state = downloading({ [CONFIG]: { loaded: 100, total: 100 } })
      expect(
        applyProgressEvent(state, fileProgress(WEIGHTS, 400, 900)),
      ).toStrictEqual(
        downloading({
          [CONFIG]: { loaded: 100, total: 100 },
          [WEIGHTS]: { loaded: 400, total: 900 },
        }),
      )
    })
  })

  describe('FileDone', () => {
    test('completes a file by setting loaded to its total', () => {
      const state = downloading({ [CONFIG]: { loaded: 60, total: 100 } })
      expect(applyProgressEvent(state, fileDone(CONFIG))).toStrictEqual(
        downloading({ [CONFIG]: { loaded: 100, total: 100 } }),
      )
    })

    test('keeps the file as it is when it was already complete', () => {
      const state = downloading({ [CONFIG]: { loaded: 100, total: 100 } })
      expect(applyProgressEvent(state, fileDone(CONFIG))).toStrictEqual(state)
    })

    test('records a file that finished before it reported any size as zero of zero', () => {
      expect(
        applyProgressEvent(downloading({}), fileDone(CONFIG)),
      ).toStrictEqual(downloading({ [CONFIG]: { loaded: 0, total: 0 } }))
    })

    test('leaves the other files alone', () => {
      const state = downloading({
        [CONFIG]: { loaded: 60, total: 100 },
        [WEIGHTS]: { loaded: 400, total: 900 },
      })
      expect(applyProgressEvent(state, fileDone(CONFIG))).toStrictEqual(
        downloading({
          [CONFIG]: { loaded: 100, total: 100 },
          [WEIGHTS]: { loaded: 400, total: 900 },
        }),
      )
    })
  })

  describe('ModelProgress', () => {
    test('adds the files it reports', () => {
      expect(
        applyProgressEvent(
          downloading({}),
          modelProgress({ [WEIGHTS]: { loaded: 400, total: 900 } }),
        ),
      ).toStrictEqual(downloading({ [WEIGHTS]: { loaded: 400, total: 900 } }))
    })

    test('keeps the files it does not mention', () => {
      const state = downloading({ [CONFIG]: { loaded: 100, total: 100 } })
      expect(
        applyProgressEvent(
          state,
          modelProgress({ [WEIGHTS]: { loaded: 400, total: 900 } }),
        ),
      ).toStrictEqual(
        downloading({
          [CONFIG]: { loaded: 100, total: 100 },
          [WEIGHTS]: { loaded: 400, total: 900 },
        }),
      )
    })

    test('lets the figures of the event win over what the state holds', () => {
      const state = downloading({
        [CONFIG]: { loaded: 10, total: 100 },
        [WEIGHTS]: { loaded: 400, total: 900 },
      })
      expect(
        applyProgressEvent(
          state,
          modelProgress({
            [CONFIG]: { loaded: 100, total: 100 },
            [WEIGHTS]: { loaded: 450, total: 900 },
          }),
        ),
      ).toStrictEqual(
        downloading({
          [CONFIG]: { loaded: 100, total: 100 },
          [WEIGHTS]: { loaded: 450, total: 900 },
        }),
      )
    })

    test('ignores the aggregate loaded and total on the event', () => {
      const event: Protocol.ProgressEvent = {
        _tag: 'ModelProgress',
        modelId: MODEL,
        loaded: 999,
        total: 9_999,
        files: { [CONFIG]: { loaded: 1, total: 2 } },
      }
      expect(applyProgressEvent(downloading({}), event)).toStrictEqual(
        downloading({ [CONFIG]: { loaded: 1, total: 2 } }),
      )
    })
  })

  describe('ModelReady', () => {
    test('ends the download as Downloaded with the sum of the file totals', () => {
      const state = downloading({
        [CONFIG]: { loaded: 100, total: 100 },
        [WEIGHTS]: { loaded: 900, total: 900 },
      })
      expect(applyProgressEvent(state, modelReady)).toStrictEqual(
        DownloadState.Downloaded({ bytes: 1_000 }),
      )
    })

    test('counts the total of a file whose last progress was short of complete', () => {
      const state = downloading({ [WEIGHTS]: { loaded: 400, total: 900 } })
      expect(applyProgressEvent(state, modelReady)).toStrictEqual(
        DownloadState.Downloaded({ bytes: 900 }),
      )
    })

    test('keeps the size the cache measured when the model was already loaded', () => {
      const state = DownloadState.Downloaded({ bytes: 273_000_000 })
      expect(applyProgressEvent(state, modelReady)).toStrictEqual(state)
    })

    test('is Downloaded with zero bytes for a model whose files were never reported', () => {
      expect(
        applyProgressEvent(DownloadState.NotDownloaded(), modelReady),
      ).toStrictEqual(DownloadState.Downloaded({ bytes: 0 }))
    })
  })

  describe('ModelFailed', () => {
    test('ends the download as Failed with the message of the error', () => {
      const state = downloading({ [WEIGHTS]: { loaded: 400, total: 900 } })
      expect(applyProgressEvent(state, modelFailed)).toStrictEqual(
        DownloadState.Failed({
          reason: 'Download (org/model): connection reset',
        }),
      )
    })

    test('says what the error says, with no model or detail when it has none', () => {
      const bare: Protocol.ProgressEvent = {
        _tag: 'ModelFailed',
        modelId: MODEL,
        error: new TransformersError({ reason: 'Device' }),
      }
      expect(applyProgressEvent(downloading({}), bare)).toStrictEqual(
        DownloadState.Failed({ reason: 'Device' }),
      )
    })

    test.each(NOT_DOWNLOADING)('fails a model that was %s', (_, state) => {
      expect(applyProgressEvent(state, modelFailed)).toStrictEqual(
        DownloadState.Failed({ reason: FAILURE.message }),
      )
    })
  })

  describe('an event on a model that is not downloading', () => {
    test.each(NOT_DOWNLOADING)(
      'a FileProgress on %s starts a fresh Downloading from that file alone',
      (_, state) => {
        expect(
          applyProgressEvent(state, fileProgress(WEIGHTS, 400, 900)),
        ).toStrictEqual(downloading({ [WEIGHTS]: { loaded: 400, total: 900 } }))
      },
    )

    test.each(NOT_DOWNLOADING)(
      'a FileInitiate on %s starts a fresh Downloading with a zero entry',
      (_, state) => {
        expect(applyProgressEvent(state, fileInitiate(CONFIG))).toStrictEqual(
          downloading({ [CONFIG]: { loaded: 0, total: 0 } }),
        )
      },
    )

    test.each(NOT_DOWNLOADING)(
      'a ModelProgress on %s starts a fresh Downloading from the reported files',
      (_, state) => {
        expect(
          applyProgressEvent(
            state,
            modelProgress({ [CONFIG]: { loaded: 1, total: 2 } }),
          ),
        ).toStrictEqual(downloading({ [CONFIG]: { loaded: 1, total: 2 } }))
      },
    )

    test('a Downloaded model that another feature loads again passes through Downloading and ends Downloaded', () => {
      const cached: DownloadState = DownloadState.Downloaded({
        bytes: 273_000_000,
      })
      const states = Array.scan(
        [
          fileInitiate(CONFIG),
          fileProgress(CONFIG, 100, 100),
          fileDone(CONFIG),
          modelReady,
        ],
        cached,
        applyProgressEvent,
      )
      expect(states.map(state => state._tag)).toStrictEqual([
        'Downloaded',
        'Downloading',
        'Downloading',
        'Downloading',
        'Downloaded',
      ])
      expect(states.at(-1)).toStrictEqual(
        DownloadState.Downloaded({ bytes: 100 }),
      )
    })
  })

  describe('a whole download', () => {
    const events: ReadonlyArray<Protocol.ProgressEvent> = [
      fileInitiate(CONFIG),
      fileDownload(CONFIG),
      fileInitiate(WEIGHTS),
      fileProgress(CONFIG, 100, 100),
      fileDone(CONFIG),
      fileDownload(WEIGHTS),
      fileProgress(WEIGHTS, 400, 900),
      fileProgress(WEIGHTS, 900, 900),
      fileDone(WEIGHTS),
    ]

    test('reaches full progress before the model is ready', () => {
      const state = applyAll(DownloadState.NotDownloaded(), events)
      expect(progress(state)).toStrictEqual(Option.some(1))
      expect(state._tag).toBe('Downloading')
    })

    test('ends Downloaded with every byte of every file', () => {
      expect(
        applyAll(DownloadState.NotDownloaded(), [...events, modelReady]),
      ).toStrictEqual(DownloadState.Downloaded({ bytes: 1_000 }))
    })

    test('ends Failed when the model fails half way', () => {
      expect(
        applyAll(DownloadState.NotDownloaded(), [
          ...events.slice(0, 7),
          modelFailed,
        ]),
      ).toStrictEqual(
        DownloadState.Failed({
          reason: 'Download (org/model): connection reset',
        }),
      )
    })

    test('a retry after a failure starts from nothing', () => {
      const failed = applyAll(DownloadState.NotDownloaded(), [
        ...events.slice(0, 7),
        modelFailed,
      ])
      expect(applyProgressEvent(failed, fileInitiate(CONFIG))).toStrictEqual(
        downloading({ [CONFIG]: { loaded: 0, total: 0 } }),
      )
    })
  })

  test('does not change the state it is given', () => {
    const files = { [CONFIG]: { loaded: 10, total: 100 } }
    const state = downloading(files)
    applyAll(state, [
      fileProgress(CONFIG, 50, 100),
      fileInitiate(WEIGHTS),
      fileDone(CONFIG),
      modelProgress({ [WEIGHTS]: { loaded: 1, total: 2 } }),
    ])
    expect(state).toStrictEqual(
      downloading({ [CONFIG]: { loaded: 10, total: 100 } }),
    )
    expect(files).toStrictEqual({ [CONFIG]: { loaded: 10, total: 100 } })
  })
})

describe('progress', () => {
  test.each(NOT_DOWNLOADING)('is None for %s', (_, state) => {
    expect(progress(state)).toStrictEqual(Option.none())
  })

  test('is None while a download has reported no files', () => {
    expect(progress(downloading({}))).toStrictEqual(Option.none())
  })

  test('is None while every reported file has an unknown size', () => {
    expect(
      progress(
        downloading({
          [CONFIG]: { loaded: 0, total: 0 },
          [WEIGHTS]: { loaded: 0, total: 0 },
        }),
      ),
    ).toStrictEqual(Option.none())
  })

  test('is the ratio of loaded to total bytes', () => {
    expect(
      progress(downloading({ [WEIGHTS]: { loaded: 250, total: 1_000 } })),
    ).toStrictEqual(Option.some(0.25))
  })

  test('is Some zero when the size is known but nothing has arrived', () => {
    expect(
      progress(downloading({ [WEIGHTS]: { loaded: 0, total: 1_000 } })),
    ).toStrictEqual(Option.some(0))
  })

  test('is Some one when everything has arrived', () => {
    expect(
      progress(downloading({ [WEIGHTS]: { loaded: 1_000, total: 1_000 } })),
    ).toStrictEqual(Option.some(1))
  })

  test('sums the files before dividing', () => {
    expect(
      progress(
        downloading({
          [CONFIG]: { loaded: 100, total: 100 },
          [WEIGHTS]: { loaded: 300, total: 900 },
        }),
      ),
    ).toStrictEqual(Option.some(0.4))
  })

  test('counts a file of unknown size as nothing, so a late-announced file does not break it', () => {
    expect(
      progress(
        downloading({
          [CONFIG]: { loaded: 50, total: 100 },
          [WEIGHTS]: { loaded: 0, total: 0 },
        }),
      ),
    ).toStrictEqual(Option.some(0.5))
  })

  test('never exceeds one, even when more bytes arrive than were announced', () => {
    expect(
      progress(downloading({ [WEIGHTS]: { loaded: 1_200, total: 1_000 } })),
    ).toStrictEqual(Option.some(1))
  })
})

describe('isBusy', () => {
  test.each([
    ['Unknown', DownloadState.Unknown()],
    ['Downloading', downloading({})],
    ['Removing', DownloadState.Removing()],
  ])('is true for %s', (_, state) => {
    expect(isBusy(state)).toBe(true)
  })

  test.each([
    ['NotDownloaded', DownloadState.NotDownloaded()],
    ['Downloaded', DownloadState.Downloaded({ bytes: 1 })],
    ['Failed', DownloadState.Failed({ reason: 'no' })],
  ])('is false for %s', (_, state) => {
    expect(isBusy(state)).toBe(false)
  })
})

describe('cachedBytes', () => {
  test('is the measured size of a Downloaded model', () => {
    expect(
      cachedBytes(DownloadState.Downloaded({ bytes: 273_000_000 })),
    ).toStrictEqual(Option.some(273_000_000))
  })

  test('is Some zero for a Downloaded model measured at zero bytes', () => {
    expect(cachedBytes(DownloadState.Downloaded({ bytes: 0 }))).toStrictEqual(
      Option.some(0),
    )
  })

  test.each(NOT_CACHED)('is None for %s', (_, state) => {
    expect(cachedBytes(state)).toStrictEqual(Option.none())
  })
})

describe('isAvailableOffline', () => {
  test('is true for a Downloaded model', () => {
    expect(isAvailableOffline(DownloadState.Downloaded({ bytes: 1 }))).toBe(
      true,
    )
  })

  test.each(NOT_CACHED)('is false for %s', (_, state) => {
    expect(isAvailableOffline(state)).toBe(false)
  })
})
