import { Array } from 'effect'
import { Command, given, message, model, story } from 'foldkit/story'
import { modifyFields } from 'foldkit/struct'
import { describe, expect, test } from 'vitest'

import { CHAT_FILTERS } from '../../../domain/chatFilter'
import { FocusSearch, Message, focusSearch, init, update } from './page'

describe('init', () => {
  test('starts with no query and the All filter', () => {
    expect(init()).toEqual({ query: '', filter: 'All' })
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
