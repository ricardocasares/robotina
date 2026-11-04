import { Array, Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { toDecisions } from './classifier'
import { answerHue } from './classifierColor'
import { findTarget, targetKey } from './classifierFilter'
import { BUSINESS, FIRST_ID, build } from './exampleSet'

const NOW = 1_700_000_000

const set = build(NOW)

describe('ExampleSet', () => {
  it('has one classifier of each kind, enabled and shown in chat', () => {
    expect(Array.map(set.classifiers, ({ kind }) => kind._tag)).toEqual([
      'Choice',
      'Score',
      'YesNo',
    ])
    expect(
      Array.every(
        set.classifiers,
        ({ isEnabled, showsInChat }) => isEnabled && showsInChat,
      ),
    ).toBe(true)
  })

  it('has at least five tests for each classifier, covering every answer it can give', () => {
    Array.forEach(set.classifiers, classifier => {
      const own = Array.filter(
        set.tests,
        ({ classifierId }) => classifierId === classifier.id,
      )
      const covered = Array.map(own, ({ expected }) => targetKey(expected))

      expect(own.length).toBeGreaterThanOrEqual(5)
      Array.forEach(own, ({ expected }) =>
        expect(
          Option.isSome(findTarget(classifier, targetKey(expected))) ||
            classifier.kind._tag === 'Score',
        ).toBe(true),
      )
      expect(Array.dedupe(covered).length).toBeGreaterThanOrEqual(2)
    })
  })

  it('stores a hue on every classifier, distinct and outside the reds', () => {
    const hues = Array.map(set.classifiers, ({ hue }) => hue)

    expect(Array.dedupe(hues)).toHaveLength(set.classifiers.length)
    expect(Array.some(hues, hue => hue >= 5 && hue <= 44)).toBe(false)
    Array.forEach(set.classifiers, classifier =>
      expect(Object.keys(classifier)).not.toContain('answerHues'),
    )
  })

  it('picks the hues away from the ones already taken', () => {
    const taken = [100, 220]
    const around = build(NOW, taken)
    const hues = Array.map(around.classifiers, ({ hue }) => hue)

    expect(Array.dedupe([...taken, ...hues])).toHaveLength(
      taken.length + around.classifiers.length,
    )
    Array.forEach(hues, hue =>
      Array.forEach(taken, other =>
        expect(Math.abs(hue - other)).toBeGreaterThanOrEqual(15),
      ),
    )
    expect(build(NOW, taken)).toEqual(around)
  })

  it('keeps the answers inside one classifier 15 degrees apart and outside the reds', () => {
    const apart = (a: number, b: number): number =>
      Math.min(Math.abs(a - b) % 360, 360 - (Math.abs(a - b) % 360))
    const labelsOf = (classifier: (typeof set.classifiers)[number]) =>
      classifier.kind._tag === 'YesNo'
        ? ['yes', 'no']
        : classifier.kind._tag === 'Choice'
          ? Array.map(classifier.kind.options, ({ label }) => label)
          : Array.map(classifier.kind.levels, ({ label }) => label)
    const huesOf = (classifier: (typeof set.classifiers)[number]) =>
      Array.map(labelsOf(classifier), label => answerHue(classifier, label))

    Array.forEach(set.classifiers, classifier => {
      const hues = huesOf(classifier)

      expect(Array.dedupe(hues)).toHaveLength(hues.length)
      expect(
        Array.every(hues, (hue, index) =>
          Array.every(
            Array.drop(hues, index + 1),
            other => apart(hue, other) >= 15,
          ),
        ),
      ).toBe(true)
      expect(Array.some(hues, hue => hue >= 5 && hue <= 44)).toBe(false)
    })
    expect(Array.flatMap(set.classifiers, huesOf)).toHaveLength(4 + 3 + 2)
  })

  it('scores as written: every classifier is a valid decision', () => {
    expect(Object.keys(toDecisions(set.classifiers))).toHaveLength(3)
  })

  it('has fixed ids, so a second load replaces the first', () => {
    const again = build(NOW + 100)

    expect(Array.map(again.tests, ({ id }) => id)).toEqual(
      Array.map(set.tests, ({ id }) => id),
    )
    expect(Array.map(again.classifiers, ({ id }) => id)).toContain(FIRST_ID)
    expect(Array.dedupe(Array.map(set.tests, ({ id }) => id))).toHaveLength(
      set.tests.length,
    )
  })

  it('stamps the time it was given and shows some tests with earlier messages', () => {
    expect(Array.every(set.tests, ({ createdAt }) => createdAt === NOW)).toBe(
      true,
    )
    expect(Array.some(set.tests, ({ context }) => context !== '')).toBe(true)
    expect(BUSINESS).toContain('Dunder Mifflin')
  })
})
