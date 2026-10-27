import {
  click,
  expect,
  given,
  role,
  scene,
  selector,
  text,
} from 'foldkit/scene'
import { describe, test } from 'vitest'

import { init, update, view } from './usage-meter'

const cacheMeter = role('meter', { name: 'Model cache' })
const storageMeter = role('meter', { name: 'Storage used' })
const messagesMeter = role('meter', { name: 'Messages today' })
const criticalFill = selector('[data-critical]')
const clearCache = role('button', { name: 'Clear cache' })

describe('Usage card', () => {
  test('shows the three meters with their value labels', () => {
    scene(
      { update, view },
      given(init()),
      expect(text('Usage')).toExist(),
      expect(storageMeter).toHaveAttr('aria-valuenow', '1640'),
      expect(messagesMeter).toHaveAttr('aria-valuenow', '128'),
      expect(cacheMeter).toHaveAttr('aria-valuenow', '460'),
      expect(text('1.6 GB / 2.0 GB')).toExist(),
      expect(text('128 / 500')).toExist(),
      expect(text('460 MB / 512 MB')).toExist(),
    )
  })

  test('the cache meter starts critical and the note warns about it', () => {
    scene(
      { update, view },
      given(init()),
      expect(criticalFill).toExist(),
      expect(text('The model cache is almost full.')).toExist(),
    )
  })

  test('clearing the cache lowers the meter and drops the critical tint', () => {
    scene(
      { update, view },
      given(init()),
      click(clearCache),
      expect(cacheMeter).toHaveAttr('aria-valuenow', '310'),
      expect(storageMeter).toHaveAttr('aria-valuenow', '1490'),
      expect(criticalFill).toBeAbsent(),
      expect(text('The model cache has room.')).toExist(),
    )
  })

  test('clear cache is disabled once the cache is empty', () => {
    scene(
      { update, view },
      given(init()),
      click(clearCache),
      click(clearCache),
      click(clearCache),
      click(clearCache),
      expect(cacheMeter).toHaveAttr('aria-valuenow', '0'),
      expect(clearCache).toBeDisabled(),
    )
  })
})
