import type { Html } from 'foldkit/html'

import { Icon } from '@robotina/ui'

/**
 * The Robotina mark: Lucide's robot (`Icon.bot`). One ink (`--brand`), so it
 * sits on any ground; the wordmark beside it is plain type.
 */
export const mark = (className: string): Html => Icon.bot(className)
