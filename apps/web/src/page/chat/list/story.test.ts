import { Array, Option, Record } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { Menu } from '@robotina/ui'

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

const VENTAS = { classifierId: AREA.id, answer: 'ventas' }

const YES = { classifierId: URGENT.id, answer: 'yes' }

const withVentasFilter = modifyFields(init(), {
  query: () => 'ana',
  filter: () => 'Unread',
  classifierFilters: () => [VENTAS],
})

const selectedItem = (classifier: Classifier, index: number, item: string) =>
  Message.GotAnswerMenuMessage({
    classifierId: classifier.id,
    message: Menu.Message.SelectedItem({ index, item }),
  })

describe('the classifier filters', () => {
  test('take the answer selected in the menu of the classifier', () => {
    story(
      update,
      given(init()),
      message(selectedItem(AREA, 2, 'answer:ventas')),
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
      message(selectedItem(AREA, 1, 'answer:soporte')),
      model(current => {
        expect(current.classifierFilters).toEqual([
          YES,
          { classifierId: AREA.id, answer: 'soporte' },
        ])
        expect(current.query).toBe('ana')
        expect(current.filter).toBe('Unread')
      }),
    )
  })

  test('keep an answer whose label reads like the Clear item', () => {
    story(
      update,
      given(init()),
      message(selectedItem(AREA, 0, 'answer:clear')),
      model(current => {
        expect(current.classifierFilters).toEqual([
          { classifierId: AREA.id, answer: 'clear' },
        ])
      }),
    )
  })

  test('lose the classifier to Clear and keep the others', () => {
    story(
      update,
      given(
        modifyFields(withVentasFilter, {
          classifierFilters: () => [VENTAS, YES],
        }),
      ),
      message(selectedItem(AREA, 3, 'clear')),
      model(current => {
        expect(current.classifierFilters).toEqual([YES])
      }),
    )
  })

  test('turn a yes/no on and off', () => {
    story(
      update,
      given(init()),
      message(
        Message.ToggledYesNoFilter({
          classifierId: URGENT.id,
          isPressed: true,
        }),
      ),
      model(current => {
        expect(current.classifierFilters).toEqual([YES])
      }),
      Command.expectNone(),
      message(
        Message.ToggledYesNoFilter({
          classifierId: URGENT.id,
          isPressed: false,
        }),
      ),
      model(current => {
        expect(current.classifierFilters).toEqual([])
      }),
      Command.expectNone(),
    )
  })

  test('give each classifier a menu of its own, made on first use', () => {
    story(
      update,
      given(init()),
      message(
        Message.GotAnswerMenuMessage({
          classifierId: AREA.id,
          message: Menu.Message.BlurredItems(),
        }),
      ),
      model(current => {
        expect(Object.keys(current.answerMenus)).toEqual([AREA.id])
        expect(
          Option.map(Record.get(current.answerMenus, AREA.id), menu => menu.id),
        ).toEqual(Option.some('chat-list-answer-menu-area'))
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
      { classifierId: AREA.id, answer: 'soporte' },
    ])
    expect(
      applyClassifierFilter(
        init(),
        AREA,
        ClassifierFilter.Target.AtLeast({ level: 'media' }),
      ).classifierFilters,
    ).toEqual([{ classifierId: AREA.id, answer: 'media' }])
  })
})

describe('the search it asks for', () => {
  const area = Option.getOrThrow(
    Array.findFirst(FIXTURE_CLASSIFIERS, ({ id }) => id === 'area'),
  )
  const ventas = { classifierId: area.id, answer: 'ventas' }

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
          { classifierId: 'gone', answer: 'yes' },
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
      message(
        Message.ToggledYesNoFilter({ classifierId: 'urgent', isPressed: true }),
      ),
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
