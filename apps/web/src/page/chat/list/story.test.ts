import { Array, Option } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { Popover, Slider } from '@robotina/ui'

import { FIXTURE_CLASSIFIERS } from '../../../classification/fixture'
import { CHAT_FILTERS } from '../../../domain/chatFilter'
import type { Classifier } from '../../../domain/classifier'
import * as ClassifierFilter from '../../../domain/classifierFilter'
import { FocusSearch, Message, focusSearch, init, update } from './page'

describe('init', () => {
  test('starts with no query, the All filter and no verdict filter', () => {
    const start = init()

    expect(start.query).toBe('')
    expect(start.filter).toBe('All')
    expect(start.maybeClassifierFilter).toEqual(Option.none())
    expect(start.filterPopover).toEqual(
      Popover.init({ id: 'chat-list-filter', isAnimated: true }),
    )
    expect(start.probabilitySlider).toEqual(
      Slider.init({
        id: 'chat-list-min-probability',
        min: 0,
        max: 100,
        step: 5,
      }),
    )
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

const AREA_FILTER = ClassifierFilter.fresh(AREA)

const withAreaFilter = modifyFields(init(), {
  query: () => 'ana',
  filter: () => 'Unread',
  maybeClassifierFilter: () => Option.some(AREA_FILTER),
})

describe('the verdict filter', () => {
  test('starts from the first target of the classifier selected, at the default minimum', () => {
    story(
      update,
      given(init()),
      message(
        Message.SelectedClassifier({ maybeClassifier: Option.some(AREA) }),
      ),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(Option.some(AREA_FILTER))
      }),
      Command.expectNone(),
    )
  })

  test('starts over when another classifier is selected', () => {
    story(
      update,
      given(withAreaFilter),
      message(
        Message.SelectedClassifier({ maybeClassifier: Option.some(URGENT) }),
      ),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(
          Option.some(ClassifierFilter.fresh(URGENT)),
        )
      }),
    )
  })

  test('is cleared by selecting no classifier', () => {
    story(
      update,
      given(withAreaFilter),
      message(Message.SelectedClassifier({ maybeClassifier: Option.none() })),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(Option.none())
        expect(current.query).toBe('ana')
        expect(current.filter).toBe('Unread')
      }),
    )
  })

  test('changes its target', () => {
    const ventas = ClassifierFilter.Target.Label({ label: 'ventas' })

    story(
      update,
      given(withAreaFilter),
      message(Message.SelectedTarget({ target: ventas })),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(
          Option.some(ClassifierFilter.withTarget(AREA_FILTER, ventas)),
        )
      }),
      Command.expectNone(),
    )
  })

  test('takes the slider value as a percentage', () => {
    story(
      update,
      given(withAreaFilter),
      message(
        Message.GotProbabilitySliderMessage({
          message: Slider.Message.PressedKeyboardNavigation({
            direction: 'StepIncrement',
            value: 60,
          }),
        }),
      ),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(
          Option.some(ClassifierFilter.withMinProbability(AREA_FILTER, 0.65)),
        )
      }),
      Command.expectNone(),
      message(
        Message.GotProbabilitySliderMessage({
          message: Slider.Message.PressedKeyboardNavigation({
            direction: 'Max',
            value: 65,
          }),
        }),
      ),
      model(current => {
        expect(
          Option.map(
            current.maybeClassifierFilter,
            filter => filter.minProbability,
          ),
        ).toEqual(Option.some(1))
      }),
    )
  })

  test('is cleared by the clear button, which leaves the query and the chip filter alone', () => {
    story(
      update,
      given(withAreaFilter),
      message(Message.ClickedClearClassifierFilter()),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(Option.none())
        expect(current.query).toBe('ana')
        expect(current.filter).toBe('Unread')
      }),
    )
  })

  test('ignores a target, a slider value and a clear when no filter is set', () => {
    story(
      update,
      given(init()),
      message(
        Message.SelectedTarget({
          target: ClassifierFilter.Target.Label({ label: 'ventas' }),
        }),
      ),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(Option.none())
      }),
      message(
        Message.GotProbabilitySliderMessage({
          message: Slider.Message.PressedKeyboardNavigation({
            direction: 'StepIncrement',
            value: 60,
          }),
        }),
      ),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(Option.none())
      }),
      message(Message.ClickedClearClassifierFilter()),
      model(current => {
        expect(current.maybeClassifierFilter).toEqual(Option.none())
      }),
    )
  })
})
