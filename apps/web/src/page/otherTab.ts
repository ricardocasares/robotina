import { Array } from 'effect'
import type { Html, HtmlBuilder } from 'foldkit/html'

import { Button, Empty, Spinner, Typography } from '@robotina/ui'

import { mark } from '../layout/logo'
import { Message } from '../message'

/**
 * What a tab shows instead of the app while Robotina runs in another tab
 * (or could not get the tab lock at all): a full-page notice with the
 * mark, why this tab is idle, and, while another tab runs Robotina, the
 * button that takes it over.
 */

const notice = (
  title: string,
  descriptions: ReadonlyArray<string>,
  actions: ReadonlyArray<Html>,
  h: HtmlBuilder<Message>,
): Html =>
  h.main(
    [h.Class('flex min-h-svh items-center justify-center bg-background p-4')],
    [
      Empty.view(
        {
          children: [
            Empty.header(
              {
                children: [
                  Empty.media({ children: [mark('size-10 text-brand', h)] }, h),
                  h.h1([h.Class(Typography.h4)], [title]),
                  ...Array.map(descriptions, description =>
                    Empty.description(
                      { className: 'text-sm/relaxed', children: [description] },
                      h,
                    ),
                  ),
                ],
              },
              h,
            ),
            Array.match(actions, {
              onEmpty: () => h.empty,
              onNonEmpty: children => Empty.content({ children }, h),
            }),
          ],
        },
        h,
      ),
    ],
  )

const useHereButton = (isTakingOver: boolean, h: HtmlBuilder<Message>): Html =>
  isTakingOver
    ? Button.view(
        {
          size: 'lg',
          isDisabled: true,
          children: [
            Spinner.view({ size: 'sm', label: 'Taking over' }, h),
            'Use here',
          ],
        },
        h,
      )
    : Button.view(
        {
          size: 'lg',
          onClick: Message.ClickedUseHere(),
          children: ['Use here'],
        },
        h,
      )

/** Another tab runs Robotina; `isTakingOver` while the button's eviction is under way. */
export const elsewhere = (
  isTakingOver: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  notice(
    'Robotina is open in another tab',
    [
      'Robotina runs in one tab at a time, so this one stays idle. Use it here and the other tab lets go.',
    ],
    [useHereButton(isTakingOver, h)],
    h,
  )

/** The browser gave this tab no lock, so it cannot tell whether another tab runs Robotina. */
export const failed = (reason: string, h: HtmlBuilder<Message>): Html =>
  notice(
    'Robotina cannot run in this tab',
    [reason, 'Reload the page to try again.'],
    [],
    h,
  )
