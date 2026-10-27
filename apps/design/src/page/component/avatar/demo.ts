import { Array, Match, Option, Schema } from 'effect'
import { Submodel, type Update } from 'foldkit'
import type { Html, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'

import { Avatar, Button, Icon } from '@whatsabi/ui'

// MODEL

const MEMBER_NAMES: ReadonlyArray<string> = [
  'Ada Lovelace',
  'Grace Hopper',
  'Alan Turing',
  'Edsger Dijkstra',
  'Margaret Hamilton',
  'Katherine Johnson',
  'Barbara Liskov',
]

const INITIAL_MEMBER_COUNT = 3

const VISIBLE_AVATAR_COUNT = 4

export const Model = Schema.Struct({
  memberCount: Schema.Number,
})
export type Model = typeof Model.Type

export const init = (): Model => ({ memberCount: INITIAL_MEMBER_COUNT })

// MESSAGE

export const Message = defineMessageUnion({
  ClickedAddMember: {},
  ClickedRemoveMember: {},
})
export type Message = typeof Message.Type

// UPDATE

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedAddMember: () => ({
      model: modifyFields(model, {
        memberCount: count => Math.min(count + 1, MEMBER_NAMES.length),
      }),
    }),
    ClickedRemoveMember: () => ({
      model: modifyFields(model, {
        memberCount: count => Math.max(count - 1, 1),
      }),
    }),
  })

// VIEW

const initialsOf = (name: string): string =>
  Array.map(name.split(' '), word => word.charAt(0)).join('')

const portraitOf = (name: string): string => {
  const hue = (name.length * 47) % 360
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 55% 62%)"/><circle cx="32" cy="25" r="11" fill="hsl(${hue} 55% 92%)"/><path d="M10 64c2-15 12-22 22-22s20 7 22 22z" fill="hsl(${hue} 55% 92%)"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const avatarOf = (
  name: string,
  options: Readonly<{ hasPicture?: boolean; size?: Avatar.Size }>,
  h: HtmlBuilder<Message>,
): Html =>
  Avatar.view(
    {
      alt: name,
      maybeSrc:
        options.hasPicture === true
          ? Option.some(portraitOf(name))
          : Option.none(),
      fallback: [initialsOf(name)],
      ...(options.size === undefined ? {} : { size: options.size }),
    },
    h,
  )

const basicDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex items-center gap-4')],
    [
      avatarOf('Ada Lovelace', { hasPicture: true }, h),
      avatarOf('Grace Hopper', {}, h),
      Avatar.view(
        {
          alt: 'Unknown contact',
          maybeSrc: Option.none(),
          fallback: [Icon.circleDot('')],
        },
        h,
      ),
    ],
  )

const SIZES: ReadonlyArray<Avatar.Size> = ['sm', 'default', 'lg']

const sizeRow = (
  label: string,
  hasPicture: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class('flex items-center gap-4')],
    [
      h.span([h.Class('w-16 text-xs text-muted-foreground')], [label]),
      ...Array.map(SIZES, size =>
        avatarOf('Alan Turing', { hasPicture, size }, h),
      ),
    ],
  )

const sizesDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col gap-4')],
    [sizeRow('Picture', true, h), sizeRow('Initials', false, h)],
  )

const groupDemo = (h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class('flex flex-col items-start gap-4')],
    [
      Avatar.group(
        {
          maybeOverflowCount: Option.none(),
          children: Array.map(Array.take(MEMBER_NAMES, 3), name =>
            avatarOf(name, { hasPicture: true }, h),
          ),
        },
        h,
      ),
      Avatar.group(
        {
          maybeOverflowCount: Option.some(
            MEMBER_NAMES.length - VISIBLE_AVATAR_COUNT,
          ),
          children: Array.map(
            Array.take(MEMBER_NAMES, VISIBLE_AVATAR_COUNT),
            name => avatarOf(name, { size: 'sm' }, h),
          ),
        },
        h,
      ),
    ],
  )

const groupChatDemo = (model: Model, h: HtmlBuilder<Message>): Html => {
  const members = Array.take(MEMBER_NAMES, model.memberCount)
  const hiddenCount = Math.max(members.length - VISIBLE_AVATAR_COUNT, 0)

  return h.div(
    [h.Class('flex w-full max-w-sm flex-col gap-4')],
    [
      h.div(
        [h.Class('flex items-center gap-3')],
        [
          Avatar.group(
            {
              maybeOverflowCount:
                hiddenCount > 0 ? Option.some(hiddenCount) : Option.none(),
              children: Array.map(
                Array.take(members, VISIBLE_AVATAR_COUNT),
                name => avatarOf(name, { hasPicture: true }, h),
              ),
            },
            h,
          ),
          h.div(
            [h.Class('flex flex-col')],
            [
              h.span([h.Class('text-sm font-medium')], ['Weekend trip']),
              h.span(
                [h.Class('text-xs text-muted-foreground')],
                [`${members.length} members`],
              ),
            ],
          ),
        ],
      ),
      h.div(
        [h.Class('flex gap-2')],
        [
          Button.view(
            {
              variant: 'outline',
              size: 'sm',
              onClick: Message.ClickedAddMember(),
              isDisabled: model.memberCount >= MEMBER_NAMES.length,
              children: ['Add member'],
            },
            h,
          ),
          Button.view(
            {
              variant: 'ghost',
              size: 'sm',
              onClick: Message.ClickedRemoveMember(),
              isDisabled: model.memberCount <= 1,
              children: ['Remove member'],
            },
            h,
          ),
        ],
      ),
    ],
  )
}

const unknownDemo = (demo: string, h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Class('text-xs text-muted-foreground')],
    [`There is no "${demo}" demo for Avatar.`],
  )

export type ViewInputs = Readonly<{ demo: string }>

export const view = Submodel.defineView<Model, Message, ViewInputs>(
  (model, { demo }, h) =>
    Match.value(demo).pipe(
      Match.when('basic', () => basicDemo(h)),
      Match.when('sizes', () => sizesDemo(h)),
      Match.when('group', () => groupDemo(h)),
      Match.when('group-chat', () => groupChatDemo(model, h)),
      Match.orElse(() => unknownDemo(demo, h)),
    ),
)
