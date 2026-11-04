import { Array, Option, Record } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { DetectMovementOrAnimationEnd, FocusButton } from '@foldkit/ui/popover'
import { Animation, Popover, Slider } from '@robotina/ui'

import { FIXTURE_CLASSIFIERS } from '../../../classification/fixture'
import { CHAT_FILTERS } from '../../../domain/chatFilter'
import type { Classifier } from '../../../domain/classifier'
import * as ClassifierFilter from '../../../domain/classifierFilter'
import * as MessageSearch from '../../../domain/messageSearch'
import {
  FocusSearch,
  Message,
  applyClassifierFilter,
  focusSearch,
  init,
  receiveResults,
  searchRequestOf,
  update,
} from './page'

describe('init', () => {
  test('starts with no query, the All filter and no verdict filter', () => {
    const start = init()

    expect(start.query).toBe('')
    expect(start.filter).toBe('All')
    expect(start.classifierFilters).toEqual([])
  })
})

describe('the query', () => {
  test('is whatever was typed, and typing issues no Command', () => {
    story(
      update,
      given(init()),
      message(Message.UpdatedQuery({ value: 'ana' })),
      model(current => {
        expect(current.query).toBe('ana')
        expect(current.filter).toBe('All')
      }),
      Command.expectNone(),
      message(Message.UpdatedQuery({ value: 'ana s' })),
      model(current => {
        expect(current.query).toBe('ana s')
      }),
      Command.expectNone(),
    )
  })

  test('is cleared by the clear button, which puts the focus back in the field', () => {
    story(
      update,
      given(
        modifyFields(init(), { query: () => 'ana', filter: () => 'Unread' }),
      ),
      message(Message.ClickedClearQuery()),
      model(current => {
        expect(current.query).toBe('')
        expect(current.filter).toBe('Unread')
      }),
      Command.expectExact(FocusSearch()),
      Command.resolve(FocusSearch, Message.CompletedFocusSearch()),
      model(current => {
        expect(current.query).toBe('')
      }),
    )
  })
})

describe('the filter', () => {
  test.each(CHAT_FILTERS)('selects %s without touching the query', filter => {
    story(
      update,
      given(modifyFields(init(), { query: () => 'ana' })),
      message(Message.SelectedFilter({ filter })),
      model(current => {
        expect(current.filter).toBe(filter)
        expect(current.query).toBe('ana')
      }),
      Command.expectNone(),
    )
  })

  test('stays on the filter that is selected again', () => {
    story(
      update,
      given(modifyFields(init(), { filter: () => 'Groups' })),
      message(Message.SelectedFilter({ filter: 'Groups' })),
      model(current => {
        expect(current.filter).toBe('Groups')
      }),
    )
  })

  test('moves from one filter to the next', () => {
    story(
      update,
      given(init()),
      message(Message.SelectedFilter({ filter: 'Unread' })),
      message(Message.SelectedFilter({ filter: 'Archived' })),
      model(current => {
        expect(current.filter).toBe('Archived')
      }),
    )
  })
})

describe('focusSearch', () => {
  test('asks to focus the search field and leaves the Model as it is', () => {
    const start = modifyFields(init(), { query: () => 'ana' })

    const result = focusSearch(start)

    expect(result.model).toBe(start)
    expect(Array.map(result.commands ?? [], command => command.name)).toEqual([
      FocusSearch().name,
    ])
  })

  test('is acknowledged without changing anything', () => {
    const start = modifyFields(init(), { query: () => 'ana' })

    story(
      update,
      given(start),
      message(Message.CompletedFocusSearch()),
      model(current => {
        expect(current).toBe(start)
      }),
      Command.expectNone(),
    )
  })
})

const classifierOf = (id: string): Classifier =>
  Array.findFirst(FIXTURE_CLASSIFIERS, classifier => classifier.id === id).pipe(
    Option.getOrThrow,
  )

const AREA = classifierOf('area')

const URGENT = classifierOf('urgent')

const VENTAS = ClassifierFilter.ofAnswer(AREA.id, 'ventas')

const YES = ClassifierFilter.ofAnswer(URGENT.id, 'yes')

const withVentasFilter = modifyFields(init(), {
  query: () => 'ana',
  filter: () => 'Unread',
  classifierFilters: () => [VENTAS],
})

const clickedAnswer = (classifier: Classifier, answer: string) =>
  Message.ClickedAnswer({ classifierId: classifier.id, answer })

const openedPanel = (classifier: Classifier) =>
  Message.GotAnswerPanelMessage({
    classifierId: classifier.id,
    message: Popover.Message.RequestedOpen(),
  })

const steppedConfidence = (value: number) =>
  Message.GotConfidenceSliderMessage({
    message: Slider.Message.PressedKeyboardNavigation({
      direction: 'StepIncrement',
      value,
    }),
  })

const settledOpening = Command.resolveAll(
  [
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation: 1 }),
  ],
  [
    Animation.WaitForAnimationSettled,
    Animation.Message.EndedAnimation({ generation: 1 }),
  ],
)

const settledClosing = Command.resolveAll(
  [FocusButton, Popover.Message.CompletedFocusButton()],
  [
    Animation.WaitForPaint,
    Animation.Message.CompletedWaitForPaint({ generation: 2 }),
  ],
  [
    DetectMovementOrAnimationEnd,
    Popover.Message.GotAnimationMessage({
      message: Animation.Message.EndedAnimation({ generation: 2 }),
    }),
  ],
)

describe('the classifier filters', () => {
  test('take the answer clicked in the panel of the classifier', () => {
    story(
      update,
      given(init()),
      message(clickedAnswer(AREA, 'ventas')),
      model(current => {
        expect(current.classifierFilters).toEqual([VENTAS])
      }),
    )
  })

  test('replace the answer of a classifier and keep the others', () => {
    story(
      update,
      given(
        modifyFields(withVentasFilter, {
          classifierFilters: () => [VENTAS, YES],
        }),
      ),
      message(clickedAnswer(AREA, 'soporte')),
      model(current => {
        expect(current.classifierFilters).toEqual([
          YES,
          ClassifierFilter.ofAnswer(AREA.id, 'soporte'),
        ])
        expect(current.query).toBe('ana')
        expect(current.filter).toBe('Unread')
      }),
    )
  })

  test('let go of an answer clicked again, keeping how sure it has to be', () => {
    story(
      update,
      given(
        modifyFields(init(), {
          classifierFilters: () => [
            {
              classifierId: AREA.id,
              maybeAnswer: Option.some('ventas'),
              minConfidence: 0.8,
            },
          ],
        }),
      ),
      message(clickedAnswer(AREA, 'ventas')),
      model(current => {
        expect(current.classifierFilters).toEqual([
          {
            classifierId: AREA.id,
            maybeAnswer: Option.none(),
            minConfidence: 0.8,
          },
        ])
      }),
    )
  })

  test('lose the classifier to Clear, which closes its panel, and keep the others', () => {
    story(
      update,
      given(
        modifyFields(withVentasFilter, {
          classifierFilters: () => [VENTAS, YES],
        }),
      ),
      message(openedPanel(AREA)),
      settledOpening,
      message(Message.ClickedClearClassifierFilter({ classifierId: AREA.id })),
      model(current => {
        expect(current.classifierFilters).toEqual([YES])
        expect(
          Option.exists(
            Record.get(current.answerPanels, AREA.id),
            panel => panel.isOpen,
          ),
        ).toBe(false)
      }),
      settledClosing,
    )
  })

  test('take the confidence of the slider for the classifier whose panel opened', () => {
    story(
      update,
      given(
        modifyFields(init(), {
          classifierFilters: () => [VENTAS, YES],
          limit: () => MessageSearch.PAGE_SIZE * 2,
        }),
      ),
      message(openedPanel(AREA)),
      settledOpening,
      message(steppedConfidence(0)),
      model(current => {
        expect(current.classifierFilters).toEqual([
          YES,
          {
            classifierId: AREA.id,
            maybeAnswer: Option.some('ventas'),
            minConfidence: 0.01,
          },
        ])
        expect(current.limit).toBe(MessageSearch.PAGE_SIZE)
      }),
    )
  })

  test('filter by confidence alone until the slider is back at the start', () => {
    story(
      update,
      given(init()),
      message(openedPanel(AREA)),
      settledOpening,
      message(steppedConfidence(0)),
      model(current => {
        expect(current.classifierFilters).toEqual([
          {
            classifierId: AREA.id,
            maybeAnswer: Option.none(),
            minConfidence: 0.01,
          },
        ])
      }),
      message(
        Message.GotConfidenceSliderMessage({
          message: Slider.Message.PressedKeyboardNavigation({
            direction: 'Min',
            value: 0.01,
          }),
        }),
      ),
      model(current => {
        expect(current.classifierFilters).toEqual([])
      }),
    )
  })

  test('go back to what they asked when Escape cancels a drag and closes the panel', () => {
    story(
      update,
      given(init()),
      message(openedPanel(AREA)),
      settledOpening,
      message(
        Message.GotConfidenceSliderMessage({
          message: Slider.Message.PressedThumb({ originValue: 0 }),
        }),
      ),
      message(
        Message.GotConfidenceSliderMessage({
          message: Slider.Message.MovedDragPointer({ value: 0.5 }),
        }),
      ),
      model(current => {
        expect(
          ClassifierFilter.minConfidenceOf(current.classifierFilters, AREA.id),
        ).toBe(0.5)
      }),
      message(
        Message.GotAnswerPanelMessage({
          classifierId: AREA.id,
          message: Popover.Message.RequestedClose(),
        }),
      ),
      settledClosing,
      message(
        Message.GotConfidenceSliderMessage({
          message: Slider.Message.CancelledDrag(),
        }),
      ),
      model(current => {
        expect(current.classifierFilters).toEqual([])
      }),
    )
  })

  test('step a yes/no through yes, no and off', () => {
    const clickedYesNo = Message.ClickedYesNoFilter({
      classifierId: URGENT.id,
    })

    story(
      update,
      given(init()),
      message(clickedYesNo),
      model(current => {
        expect(current.classifierFilters).toEqual([YES])
      }),
      Command.expectNone(),
      message(clickedYesNo),
      model(current => {
        expect(current.classifierFilters).toEqual([
          ClassifierFilter.ofAnswer(URGENT.id, 'no'),
        ])
      }),
      Command.expectNone(),
      message(clickedYesNo),
      model(current => {
        expect(current.classifierFilters).toEqual([])
      }),
      Command.expectNone(),
    )
  })

  test('give each classifier a panel of its own, made on first use', () => {
    story(
      update,
      given(init()),
      message(
        Message.GotAnswerPanelMessage({
          classifierId: AREA.id,
          message: Popover.Message.BlurredPanel(),
        }),
      ),
      model(current => {
        expect(Object.keys(current.answerPanels)).toEqual([AREA.id])
        expect(
          Option.map(
            Record.get(current.answerPanels, AREA.id),
            panel => panel.id,
          ),
        ).toEqual(Option.some('chat-list-answer-panel-area'))
      }),
    )
  })

  test('are replaced by the one an address names, its level when it says or above', () => {
    const applied = applyClassifierFilter(
      modifyFields(withVentasFilter, {
        classifierFilters: () => [VENTAS, YES],
      }),
      AREA,
      ClassifierFilter.Target.Label({ label: 'soporte' }),
    )

    expect(applied.classifierFilters).toEqual([
      ClassifierFilter.ofAnswer(AREA.id, 'soporte'),
    ])
    expect(
      applyClassifierFilter(
        init(),
        AREA,
        ClassifierFilter.Target.AtLeast({ level: 'media' }),
      ).classifierFilters,
    ).toEqual([ClassifierFilter.ofAnswer(AREA.id, 'media')])
  })
})

describe('the search it asks for', () => {
  const area = Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, ({ id }) => id === 'area'),
  )
  const ventas = ClassifierFilter.ofAnswer(area.id, 'ventas')

  test('is none while there is no query and no filter that means something', () => {
    expect(searchRequestOf(init(), FIXTURE_CLASSIFIERS).maybeCriteria).toEqual(
      Option.none(),
    )
    expect(
      searchRequestOf(
        modifyFields(init(), {
          query: () => '   ',
          classifierFilters: () => [ventas],
        }),
        [],
      ).maybeCriteria,
    ).toEqual(Option.none())
  })

  test('holds the query as a needle, the chip and the filters that mean something', () => {
    const request = searchRequestOf(
      modifyFields(init(), {
        query: () => '  FACTURA ',
        filter: () => 'Unread',
        classifierFilters: () => [
          ventas,
          ClassifierFilter.ofAnswer('gone', 'yes'),
        ],
      }),
      FIXTURE_CLASSIFIERS,
    )

    expect(request).toEqual({
      maybeCriteria: Option.some({
        needle: 'factura',
        chatFilter: 'Unread',
        filters: [ventas],
      }),
      limit: MessageSearch.PAGE_SIZE,
    })
  })

  test('asks for more with each Show more, and starts over when what it looks for changes', () => {
    story(
      update,
      given(init()),
      message(Message.ClickedShowMore()),
      message(Message.ClickedShowMore()),
      model(current => {
        expect(current.limit).toBe(3 * MessageSearch.PAGE_SIZE)
      }),
      Command.expectNone(),
      message(Message.UpdatedQuery({ value: 'ana' })),
      model(current => {
        expect(current.limit).toBe(MessageSearch.PAGE_SIZE)
      }),
      message(Message.ClickedShowMore()),
      message(Message.SelectedFilter({ filter: 'Unread' })),
      model(current => {
        expect(current.limit).toBe(MessageSearch.PAGE_SIZE)
      }),
      message(Message.ClickedShowMore()),
      message(Message.ClickedYesNoFilter({ classifierId: 'urgent' })),
      model(current => {
        expect(current.limit).toBe(MessageSearch.PAGE_SIZE)
      }),
    )
  })

  test('starts over when the address names a filter', () => {
    const start = modifyFields(init(), {
      limit: () => 2 * MessageSearch.PAGE_SIZE,
    })

    expect(
      applyClassifierFilter(
        start,
        area,
        ClassifierFilter.Target.Label({ label: 'ventas' }),
      ).limit,
    ).toBe(MessageSearch.PAGE_SIZE)
  })

  test('keeps what the chat area found', () => {
    const results = MessageSearch.Results.Found({ hits: [], total: 0 })

    expect(receiveResults(init(), results).results).toEqual(results)
  })
})
