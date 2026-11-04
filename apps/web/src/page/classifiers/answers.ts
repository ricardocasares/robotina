import { Array, Option, pipe } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Card, Progress, Select, Tint } from '@robotina/ui'

import * as ClassificationRun from '../../domain/classificationRun'
import {
  type Classifier,
  type ClassifierId,
  Kind,
} from '../../domain/classifier'
import * as ClassifierColor from '../../domain/classifierColor'
import { Target } from '../../domain/classifierFilter'

/**
 * How the classifiers answered the messages of a range, for the pages that
 * show it (the Test in chats page, the dashboard): the `Select` that picks
 * the range, and one classifier's card with a bar per answer, each a link to
 * the chats that got it.
 */

const NOTE_CLASS_NAME = 'text-xs/relaxed text-muted-foreground'

const ROW_LINK_CLASS_NAME =
  'block rounded-md px-2 py-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/30'

const PERCENT = 100

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? '' : 's'}`

export type RangeSelectConfig<Message> = Readonly<{
  id: string
  range: ClassificationRun.Range
  onChange: (key: string) => Message
}>

export const rangeSelect = <Message>(
  config: RangeSelectConfig<Message>,
  h: HtmlBuilder<Message>,
): Html =>
  Select.view(
    {
      id: config.id,
      value: ClassificationRun.rangeKey(config.range),
      onChange: config.onChange,
      label: ['Messages from'],
      className: 'w-48',
      children: Array.map(ClassificationRun.RANGES, range =>
        Select.option(
          {
            value: ClassificationRun.rangeKey(range),
            children: [ClassificationRun.rangeLabel(range)],
          },
          h,
        ),
      ),
    },
    h,
  )

export type CardConfig = Readonly<{
  classifier: Classifier
  buckets: ReadonlyArray<ClassificationRun.Bucket>
  /** The chat list, filtered to one answer of one classifier. */
  toChatHref: (classifierId: ClassifierId, target: Target) => string
}>

const targetOf = (classifier: Classifier, label: string): Target =>
  Kind.matchOrElse<Target>(
    classifier.kind,
    {
      Score: ({ levels }) =>
        pipe(
          Array.findFirstIndex(levels, level => level.label === label),
          Option.match({
            onNone: () => Target.Label({ label }),
            onSome: index =>
              index === levels.length - 1
                ? Target.Label({ label })
                : Target.AtLeast({ level: label }),
          }),
        ),
    },
    () => Target.Label({ label }),
  )

const bucketRow = <Message>(
  config: CardConfig,
  bucket: ClassificationRun.Bucket,
  index: number,
  total: number,
  h: HtmlBuilder<Message>,
): Html => {
  const { classifier } = config
  const percent = Math.round((bucket.count / total) * PERCENT)

  return h.keyed('li')(
    bucket.label,
    Tint.attributes(ClassifierColor.answerHue(classifier, bucket.label), h),
    [
      h.a(
        [
          h.Href(
            config.toChatHref(
              classifier.id,
              targetOf(classifier, bucket.label),
            ),
          ),
          h.Class(ROW_LINK_CLASS_NAME),
        ],
        [
          Progress.view(
            {
              id: `classifier-answer-bar-${classifier.id}-${index}`,
              value: bucket.count,
              max: total,
              label: [bucket.label],
              valueLabel: [`${bucket.count} · ${percent}%`],
              indicatorClassName: 'bg-tint',
            },
            h,
          ),
        ],
      ),
    ],
  )
}

const answersOf = <Message>(
  config: CardConfig,
  h: HtmlBuilder<Message>,
): Html => {
  const total = ClassificationRun.totalOf(config.buckets)

  return total === 0
    ? h.p([h.Class(NOTE_CLASS_NAME)], ['No answers yet.'])
    : h.ul(
        [h.Class('flex flex-col gap-1')],
        Array.map(config.buckets, (bucket, index) =>
          bucketRow(config, bucket, index, total, h),
        ),
      )
}

/** Fills the height it is given, so the cards on a row of a grid end level. */
export const card = <Message>(
  config: CardConfig,
  h: HtmlBuilder<Message>,
): Html =>
  h.keyed('div')(
    config.classifier.id,
    [],
    [
      Card.view(
        {
          className: 'h-full',
          children: [
            Card.header(
              {
                children: [
                  Card.title(
                    {
                      className: 'flex items-center gap-2',
                      children: [
                        Tint.dot(config.classifier.hue, h),
                        h.span([], [config.classifier.name]),
                      ],
                    },
                    h,
                  ),
                  Card.description(
                    { children: [config.classifier.question] },
                    h,
                  ),
                  Card.action(
                    {
                      children: [
                        h.span(
                          [h.Class(`${NOTE_CLASS_NAME} tabular-nums`)],
                          [
                            plural(
                              ClassificationRun.totalOf(config.buckets),
                              'answer',
                            ),
                          ],
                        ),
                      ],
                    },
                    h,
                  ),
                ],
              },
              h,
            ),
            Card.content({ children: [answersOf(config, h)] }, h),
          ],
        },
        h,
      ),
    ],
  )
