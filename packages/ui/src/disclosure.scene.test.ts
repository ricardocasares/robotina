import { Option, Schema } from 'effect'
import type { Update } from 'foldkit'
import type { HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import {
  click,
  expect,
  given,
  keydown,
  scene,
  selector,
  within,
} from 'foldkit/scene'
import { modifyFields } from 'foldkit/struct'
import { describe, test } from 'vitest'

import * as Disclosure from './disclosure'

const Question = Schema.Literals(['link', 'privacy'])
type Question = typeof Question.Type

const Message = defineMessageUnion({
  ToggledQuestion: { question: Question, isOpen: Schema.Boolean },
})
type Message = typeof Message.Type

const Model = Schema.Struct({ maybeOpenQuestion: Schema.Option(Question) })
type Model = typeof Model.Type

const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ToggledQuestion: ({ question, isOpen }) => ({
      model: modifyFields(model, {
        maybeOpenQuestion: () =>
          isOpen ? Option.some(question) : Option.none(),
      }),
    }),
  })

type Options = Readonly<{
  isDisabled?: boolean
  className?: string
}>

const disclosure = (
  model: Model,
  question: Question,
  label: string,
  answer: string,
  h: HtmlBuilder<Message>,
  options: Options = {},
) =>
  Disclosure.view(
    {
      id: `faq-${question}`,
      isOpen: Option.exists(model.maybeOpenQuestion, open => open === question),
      onToggle: isOpen => Message.ToggledQuestion({ question, isOpen }),
      label: [label],
      children: [h.p([], [answer])],
      ...options,
    },
    h,
  )

const view =
  (options: Options = {}) =>
  (model: Model, h: HtmlBuilder<Message>) =>
    Disclosure.accordion(
      {
        children: [
          disclosure(
            model,
            'link',
            'How do I link a device?',
            'Open Linked devices and scan the code.',
            h,
            options,
          ),
          disclosure(
            model,
            'privacy',
            'Who can read my chats?',
            'Only you and the people in them.',
            h,
          ),
        ],
      },
      h,
    )

const linkRoot = selector('[data-slot="disclosure"]')
const linkTrigger = selector('#faq-link-button')
const linkPanel = selector('#faq-link-panel')
const linkInert = within(linkRoot, selector('[inert]'))
const privacyTrigger = selector('#faq-privacy-button')

const closed: Model = { maybeOpenQuestion: Option.none() }

describe('Disclosure', () => {
  test("renders Foldkit's attributes and the Mira trigger classes", () => {
    scene(
      { update, view: view() },
      given(closed),
      expect(linkTrigger).toHaveAttr('type', 'button'),
      expect(linkTrigger).toHaveAttr('aria-expanded', 'false'),
      expect(linkTrigger).not.toHaveAttr('aria-controls'),
      expect(linkTrigger).not.toHaveAttr('data-open'),
      expect(linkTrigger).toHaveText('How do I link a device?'),
      expect(linkTrigger).toHaveClass('text-xs/relaxed'),
      expect(linkTrigger).toHaveClass('font-medium'),
      expect(linkTrigger).toHaveClass('hover:underline'),
      expect(linkRoot).not.toHaveAttr('data-open'),
      expect(linkRoot).toHaveClass('data-open:bg-muted/50'),
    )
  })

  test('the panel is mounted, hidden and inert while closed', () => {
    scene(
      { update, view: view() },
      given(closed),
      expect(linkPanel).toExist(),
      expect(linkPanel).not.toHaveAttr('data-open'),
      expect(linkPanel).toHaveClass('overflow-hidden'),
      expect(linkInert).toHaveAttr('aria-hidden', 'true'),
    )
  })

  test('clicking opens it and sets the open hook everywhere', () => {
    scene(
      { update, view: view() },
      given(closed),
      click(linkTrigger),
      expect(linkTrigger).toHaveAttr('aria-expanded', 'true'),
      expect(linkTrigger).toHaveAttr('aria-controls', 'faq-link-panel'),
      expect(linkTrigger).toHaveAttr('data-open', ''),
      expect(linkPanel).toHaveAttr('data-open', ''),
      expect(linkRoot).toHaveAttr('data-open', ''),
      expect(linkInert).not.toExist(),
    )
  })

  test('clicking an open disclosure closes it again', () => {
    scene(
      { update, view: view() },
      given(closed),
      click(linkTrigger),
      click(linkTrigger),
      expect(linkTrigger).toHaveAttr('aria-expanded', 'false'),
      expect(linkRoot).not.toHaveAttr('data-open'),
    )
  })

  test('Enter and Space toggle it too', () => {
    scene(
      { update, view: view() },
      given(closed),
      keydown(linkTrigger, 'Enter'),
      expect(linkTrigger).toHaveAttr('aria-expanded', 'true'),
      keydown(linkTrigger, ' '),
      expect(linkTrigger).toHaveAttr('aria-expanded', 'false'),
    )
  })

  test('the parent decides whether opening one closes the others', () => {
    scene(
      { update, view: view() },
      given(closed),
      click(linkTrigger),
      click(privacyTrigger),
      expect(linkTrigger).toHaveAttr('aria-expanded', 'false'),
      expect(privacyTrigger).toHaveAttr('aria-expanded', 'true'),
    )
  })

  test('a disabled disclosure carries the hook and is disabled', () => {
    scene(
      { update, view: view({ isDisabled: true }) },
      given(closed),
      expect(linkTrigger).toHaveAttr('data-disabled', ''),
      expect(linkTrigger).toHaveAttr('aria-disabled', 'true'),
      expect(linkTrigger).toBeDisabled(),
      expect(linkTrigger).toHaveClass('data-disabled:opacity-50'),
    )
  })

  test("the consumer's className wins over a default", () => {
    scene(
      { update, view: view({ className: 'bg-card' }) },
      given(closed),
      expect(linkRoot).toHaveClass('bg-card'),
    )
  })

  test('the accordion draws the border and the dividers', () => {
    scene(
      { update, view: view() },
      given(closed),
      expect(selector('[data-slot="accordion"]')).toHaveClass('border'),
      expect(selector('[data-slot="accordion"]')).toHaveClass('rounded-md'),
      expect(selector('[data-slot="accordion"]')).toHaveClass(
        '*:not-last:border-b',
      ),
    )
  })
})
