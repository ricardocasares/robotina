import { Option } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Alert, Icon, Spinner } from '@robotina/ui'

import { NO_CLASSIFIER, maybeMissingModel } from '../../classification/worker'
import { ClassificationState } from '../../domain/classificationState'
import { settingsModelsRouter } from '../../route'

/**
 * Where the answering of messages stands, in plain words, for the pages of
 * the Classifiers area. What blocks the person (a model to download, a
 * failure) is an `Alert` with what to do; everything else is a quiet line.
 */

const LINE_CLASS_NAME =
  'flex flex-wrap items-center gap-x-2 gap-y-1 text-xs/relaxed text-muted-foreground'

const LINK_CLASS_NAME = 'underline underline-offset-3 hover:text-foreground'

const line = <Message>(
  icon: Html,
  text: string,
  h: HtmlBuilder<Message>,
): Html => h.p([h.Class(LINE_CLASS_NAME)], [icon, h.span([], [text])])

const offLine = (reason: string): string =>
  reason === NO_CLASSIFIER
    ? 'Every classifier is off, so new messages are not being answered.'
    : 'Getting ready to answer your messages…'

export const view = <Message>(
  classification: ClassificationState,
  h: HtmlBuilder<Message>,
): Html =>
  ClassificationState.match<Html>(classification, {
    Off: ({ reason }) =>
      Option.match(maybeMissingModel(reason), {
        onNone: () => line(Icon.scale('size-3.5 shrink-0'), offLine(reason), h),
        onSome: name =>
          Alert.view(
            {
              icon: Icon.triangleAlert(''),
              title: [`${name} is not downloaded`],
              description: [
                'Robotina needs it to answer your questions. ',
                h.a(
                  [
                    h.Href(settingsModelsRouter({ kind: 'decision' })),
                    h.Class(LINK_CLASS_NAME),
                  ],
                  [`Download ${name}`],
                ),
                '.',
              ],
            },
            h,
          ),
      }),
    Idle: () =>
      line(
        Icon.circleCheck('size-3.5 shrink-0'),
        'Up to date. New messages are answered as they arrive.',
        h,
      ),
    Working: ({ pending }) =>
      line(
        Spinner.view({ size: 'sm', label: 'Answering messages' }, h),
        `Answering messages · ${pending} to go`,
        h,
      ),
    Failed: ({ reason }) =>
      Alert.view(
        {
          variant: 'destructive',
          icon: Icon.triangleAlert(''),
          title: ['Robotina stopped answering messages'],
          description: [reason],
        },
        h,
      ),
  })
