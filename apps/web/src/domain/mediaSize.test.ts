import { Option } from 'effect'
import { describe, expect, test } from 'vitest'

import { type Bounds, fit, fromDimensions } from './mediaSize'

const BOUNDS: Bounds = {
  maxWidth: 260,
  maxHeight: 320,
  minWidth: 120,
  minHeight: 96,
}

describe('fromDimensions', () => {
  test('a width and a height make a size', () => {
    expect(fromDimensions(640, 480)).toEqual(
      Option.some({ width: 640, height: 480 }),
    )
  })

  test('a missing or zero dimension makes none', () => {
    expect(fromDimensions(undefined, 480)).toEqual(Option.none())
    expect(fromDimensions(640, undefined)).toEqual(Option.none())
    expect(fromDimensions(0, 480)).toEqual(Option.none())
  })
})

describe('fit', () => {
  test('a landscape photo is scaled down to the maximum width, keeping its proportions', () => {
    expect(fit({ width: 1600, height: 1200 }, BOUNDS)).toEqual({
      width: 260,
      height: 195,
    })
  })

  test('a portrait photo is scaled down to the maximum height', () => {
    expect(fit({ width: 1200, height: 1600 }, BOUNDS)).toEqual({
      width: 240,
      height: 320,
    })
  })

  test('a small image is never scaled up', () => {
    expect(fit({ width: 200, height: 150 }, BOUNDS)).toEqual({
      width: 200,
      height: 150,
    })
  })

  test('a panorama or a long screenshot still gets a box of the minimum size', () => {
    expect(fit({ width: 4000, height: 400 }, BOUNDS)).toEqual({
      width: 260,
      height: 96,
    })
    expect(fit({ width: 300, height: 6000 }, BOUNDS)).toEqual({
      width: 120,
      height: 320,
    })
  })
})
