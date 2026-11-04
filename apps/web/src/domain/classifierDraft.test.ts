import { Array, Option } from 'effect'
import { describe, expect, it } from 'vitest'

import { type Classifier, Kind, MAX_LEVELS, MIN_OPTIONS } from './classifier'
import * as ClassifierColor from './classifierColor'
import * as ClassifierDraft from './classifierDraft'
import { type Draft, type OptionDraft } from './classifierDraft'

const option = (label: string, description = ''): OptionDraft => ({
  label,
  description,
})

const labelsOf = (list: ReadonlyArray<OptionDraft>): ReadonlyArray<string> =>
  Array.map(list, entry => entry.label)

const choiceDraft: Draft = {
  ...ClassifierDraft.empty(),
  name: 'Área',
  question: '¿A qué área corresponde message?',
  kind: 'Choice',
  options: [option('contabilidad', 'Facturas'), option('soporte')],
}

const existing: Classifier = {
  id: 'area',
  name: 'Área',
  question: '¿A qué área corresponde message?',
  kind: Kind.Choice({
    options: [
      { label: 'contabilidad', maybeDescription: Option.some('Facturas') },
      { label: 'soporte', maybeDescription: Option.none() },
    ],
  }),
  isEnabled: true,
  showsInChat: true,
  hue: 200,
  version: 3,
  updatedAt: 100,
}

const score: Classifier = {
  id: 'urgency',
  name: 'Urgencia',
  question: '¿Qué tan urgente es message?',
  kind: Kind.Score({
    levels: [
      { label: 'baja', maybeDescription: Option.some('Puede esperar') },
      { label: 'media', maybeDescription: Option.none() },
      { label: 'alta', maybeDescription: Option.some('Hoy') },
    ],
  }),
  isEnabled: false,
  showsInChat: false,
  hue: 200,
  version: 1,
  updatedAt: 5,
}

const yesNo: Classifier = {
  id: 'human',
  name: 'Humano',
  question: '¿message necesita una persona?',
  kind: Kind.YesNo({
    maybeYes: Option.some('Pide hablar con alguien'),
    maybeNo: Option.none(),
  }),
  isEnabled: true,
  showsInChat: false,
  hue: 200,
  version: 2,
  updatedAt: 7,
}

const scaleOf = (count: number): Draft => ({
  ...ClassifierDraft.empty(),
  kind: 'Score',
  levels: Array.makeBy(count, index => option(`nivel ${index}`)),
})

describe('empty', () => {
  it('is a choice with two empty options and three empty levels, enabled and shown in chat', () => {
    const draft = ClassifierDraft.empty()

    expect(draft.kind).toBe('Choice')
    expect(draft.name).toBe('')
    expect(draft.question).toBe('')
    expect(draft.options).toEqual([option(''), option('')])
    expect(draft.levels).toEqual([option(''), option(''), option('')])
    expect(draft.yes).toBe('')
    expect(draft.no).toBe('')
    expect(draft.isEnabled).toBe(true)
    expect(draft.showsInChat).toBe(true)
  })

  it('is a fresh value each time', () => {
    expect(ClassifierDraft.empty()).not.toBe(ClassifierDraft.empty())
  })
})

describe('fromClassifier', () => {
  it('fills the options of a choice and leaves the other kinds as empty has them', () => {
    const draft = ClassifierDraft.fromClassifier(existing)

    expect(draft).toEqual({
      ...ClassifierDraft.empty(),
      name: 'Área',
      question: existing.question,
      kind: 'Choice',
      options: [option('contabilidad', 'Facturas'), option('soporte', '')],
    })
  })

  it('fills the levels of a scale, the flags and the kind', () => {
    const draft = ClassifierDraft.fromClassifier(score)

    expect(draft.kind).toBe('Score')
    expect(draft.levels).toEqual([
      option('baja', 'Puede esperar'),
      option('media'),
      option('alta', 'Hoy'),
    ])
    expect(draft.options).toEqual(ClassifierDraft.empty().options)
    expect(draft.isEnabled).toBe(false)
    expect(draft.showsInChat).toBe(false)
  })

  it('fills what a yes and a no look like, an absent side as an empty string', () => {
    const draft = ClassifierDraft.fromClassifier(yesNo)

    expect(draft.kind).toBe('YesNo')
    expect(draft.yes).toBe('Pide hablar con alguien')
    expect(draft.no).toBe('')
  })

  it('round-trips through toClassifier for each kind, keeping the version and the time it is given', () => {
    Array.forEach([existing, score, yesNo], classifier => {
      const draft = ClassifierDraft.fromClassifier(classifier)

      expect(
        ClassifierDraft.toClassifier(
          draft,
          classifier.id,
          Option.some(classifier),
          classifier.updatedAt,
        ),
      ).toEqual(classifier)
      expect(ClassifierDraft.changesDefinition(draft, classifier)).toBe(false)
    })
  })
})

describe('lists', () => {
  it('names the list of a kind and has none for a yes/no', () => {
    const draft = ClassifierDraft.empty()

    expect(ClassifierDraft.listOf(draft, 'Choice')).toBe(draft.options)
    expect(ClassifierDraft.listOf(draft, 'Score')).toBe(draft.levels)
    expect(ClassifierDraft.maybeListKind(draft)).toEqual(Option.some('Choice'))
    expect(
      ClassifierDraft.maybeListKind(ClassifierDraft.selectKind(draft, 'Score')),
    ).toEqual(Option.some('Score'))
    expect(
      ClassifierDraft.maybeListKind(ClassifierDraft.selectKind(draft, 'YesNo')),
    ).toEqual(Option.none())
  })
})

describe('setLabel and setDescription', () => {
  it('changes the label of one option and nothing else', () => {
    const next = ClassifierDraft.setLabel(choiceDraft, 'Choice', 1, 'ventas')

    expect(next.options).toEqual([
      option('contabilidad', 'Facturas'),
      option('ventas'),
    ])
    expect(next.levels).toBe(choiceDraft.levels)
  })

  it('changes a level of a scale', () => {
    const next = ClassifierDraft.setLabel(scaleOf(3), 'Score', 2, 'alta')

    expect(labelsOf(next.levels)).toEqual(['nivel 0', 'nivel 1', 'alta'])
  })

  it('changes a description and leaves an out of range index alone', () => {
    const next = ClassifierDraft.setDescription(
      choiceDraft,
      'Choice',
      1,
      'Bugs',
    )

    expect(next.options[1]).toEqual(option('soporte', 'Bugs'))
    expect(
      ClassifierDraft.setLabel(choiceDraft, 'Choice', 9, 'nada').options,
    ).toEqual(choiceDraft.options)
  })
})

describe('addOption', () => {
  it('appends an empty option to a choice with no limit', () => {
    const many: Draft = {
      ...choiceDraft,
      options: Array.makeBy(MAX_LEVELS + 3, index => option(`o${index}`)),
    }

    expect(ClassifierDraft.canAddOption(many, 'Choice')).toBe(true)
    const next = ClassifierDraft.addOption(many, 'Choice')
    expect(next.options).toHaveLength(MAX_LEVELS + 4)
    expect(next.options[MAX_LEVELS + 3]).toEqual(option(''))
  })

  it('appends a level to a scale below the maximum', () => {
    const next = ClassifierDraft.addOption(scaleOf(MAX_LEVELS - 1), 'Score')

    expect(next.levels).toHaveLength(MAX_LEVELS)
    expect(next.levels[MAX_LEVELS - 1]).toEqual(option(''))
  })

  it('leaves a scale at the maximum as it is', () => {
    const full = scaleOf(MAX_LEVELS)

    expect(ClassifierDraft.canAddOption(full, 'Score')).toBe(false)
    expect(ClassifierDraft.addOption(full, 'Score')).toBe(full)
  })
})

describe('removeOption', () => {
  it('removes the option at the index', () => {
    const three: Draft = {
      ...choiceDraft,
      options: [option('a'), option('b'), option('c')],
    }

    expect(ClassifierDraft.canRemoveOption(three, 'Choice')).toBe(true)
    expect(
      labelsOf(ClassifierDraft.removeOption(three, 'Choice', 1).options),
    ).toEqual(['a', 'c'])
  })

  it('never goes below the minimum', () => {
    expect(choiceDraft.options).toHaveLength(MIN_OPTIONS)
    expect(ClassifierDraft.canRemoveOption(choiceDraft, 'Choice')).toBe(false)
    expect(ClassifierDraft.removeOption(choiceDraft, 'Choice', 0)).toBe(
      choiceDraft,
    )

    const twoLevels = scaleOf(MIN_OPTIONS)
    expect(ClassifierDraft.removeOption(twoLevels, 'Score', 0)).toBe(twoLevels)
  })
})

describe('moveOption', () => {
  const four: Draft = {
    ...choiceDraft,
    options: [option('a'), option('b'), option('c'), option('d')],
  }

  it('swaps an option in the middle with its neighbour', () => {
    expect(
      labelsOf(ClassifierDraft.moveOption(four, 'Choice', 1, 'Up').options),
    ).toEqual(['b', 'a', 'c', 'd'])
    expect(
      labelsOf(ClassifierDraft.moveOption(four, 'Choice', 1, 'Down').options),
    ).toEqual(['a', 'c', 'b', 'd'])
  })

  it('moves the first and the last toward the inside', () => {
    expect(
      labelsOf(ClassifierDraft.moveOption(four, 'Choice', 0, 'Down').options),
    ).toEqual(['b', 'a', 'c', 'd'])
    expect(
      labelsOf(ClassifierDraft.moveOption(four, 'Choice', 3, 'Up').options),
    ).toEqual(['a', 'b', 'd', 'c'])
  })

  it('leaves the first up and the last down where they are', () => {
    expect(
      labelsOf(ClassifierDraft.moveOption(four, 'Choice', 0, 'Up').options),
    ).toEqual(['a', 'b', 'c', 'd'])
    expect(
      labelsOf(ClassifierDraft.moveOption(four, 'Choice', 3, 'Down').options),
    ).toEqual(['a', 'b', 'c', 'd'])
  })

  it('keeps each option with its description and moves the levels of a scale', () => {
    const levels: Draft = {
      ...ClassifierDraft.empty(),
      kind: 'Score',
      levels: [option('baja', 'x'), option('alta', 'y')],
    }

    expect(
      ClassifierDraft.moveOption(levels, 'Score', 0, 'Down').levels,
    ).toEqual([option('alta', 'y'), option('baja', 'x')])
  })
})

describe('selectKind', () => {
  it('changes the kind and keeps what was typed for the others', () => {
    const typed: Draft = {
      ...choiceDraft,
      levels: [option('baja'), option('alta')],
      yes: 'pide algo',
      no: 'no pide nada',
    }
    const asked = ClassifierDraft.selectKind(typed, 'YesNo')

    expect(asked.kind).toBe('YesNo')
    expect(asked.options).toBe(typed.options)
    expect(asked.levels).toBe(typed.levels)
    expect(ClassifierDraft.selectKind(asked, 'Choice')).toEqual(typed)
  })
})

describe('the plain setters', () => {
  it('set the name, the question, what a yes and a no look like and the flags', () => {
    const draft = ClassifierDraft.empty()

    expect(ClassifierDraft.setName(draft, 'n').name).toBe('n')
    expect(ClassifierDraft.setQuestion(draft, 'q').question).toBe('q')
    expect(ClassifierDraft.setYes(draft, 'y').yes).toBe('y')
    expect(ClassifierDraft.setNo(draft, 'no').no).toBe('no')
    expect(ClassifierDraft.setEnabled(draft, false).isEnabled).toBe(false)
    expect(ClassifierDraft.setShowsInChat(draft, false).showsInChat).toBe(false)
  })
})

describe('issues', () => {
  it('asks for a name and a question, ignoring whitespace', () => {
    const draft = ClassifierDraft.fromClassifier(existing)

    expect(
      ClassifierDraft.issues(ClassifierDraft.setName(draft, '   ')),
    ).toEqual([ClassifierDraft.Issue.MissingName()])
    expect(
      ClassifierDraft.issues(ClassifierDraft.setQuestion(draft, ' \n ')),
    ).toEqual([ClassifierDraft.Issue.MissingQuestion()])
  })

  it('has none for a complete draft', () => {
    expect(ClassifierDraft.issues(choiceDraft)).toEqual([])
    expect(ClassifierDraft.isValid(choiceDraft)).toBe(true)
  })

  it('asks for a label for every empty option, naming its index', () => {
    const draft = ClassifierDraft.setLabel(choiceDraft, 'Choice', 1, '  ')

    expect(ClassifierDraft.issues(draft)).toEqual([
      ClassifierDraft.Issue.MissingLabel({ kind: 'Choice', index: 1 }),
    ])
    expect(ClassifierDraft.isValid(draft)).toBe(false)
  })

  it('asks for more options when the list is shorter than the minimum', () => {
    const draft: Draft = { ...choiceDraft, options: [option('solo')] }

    expect(ClassifierDraft.issues(draft)).toEqual([
      ClassifierDraft.Issue.TooFewOptions({
        kind: 'Choice',
        minimum: MIN_OPTIONS,
      }),
    ])
  })

  it('flags a label used before, compared trimmed and ignoring case, at the later index', () => {
    const draft: Draft = {
      ...choiceDraft,
      options: [option('Soporte'), option('ventas'), option('  soporte ')],
    }

    expect(ClassifierDraft.issues(draft)).toEqual([
      ClassifierDraft.Issue.DuplicateLabel({
        kind: 'Choice',
        index: 2,
        label: '  soporte ',
      }),
    ])
  })

  it('flags more levels than a scale allows, but not that many options in a choice', () => {
    const tooMany = scaleOf(MAX_LEVELS + 1)
    const named: Draft = { ...tooMany, name: 'n', question: 'q' }

    expect(ClassifierDraft.issues(named)).toEqual([
      ClassifierDraft.Issue.TooManyLevels({ maximum: MAX_LEVELS }),
    ])
    expect(
      ClassifierDraft.issues({
        ...choiceDraft,
        options: Array.makeBy(MAX_LEVELS + 1, index => option(`o${index}`)),
      }),
    ).toEqual([])
  })

  it('looks at the selected kind only: a yes/no has no list issues', () => {
    const draft: Draft = {
      ...choiceDraft,
      kind: 'YesNo',
      options: [option('')],
      levels: [],
    }

    expect(ClassifierDraft.issues(draft)).toEqual([])
    expect(ClassifierDraft.isValid(draft)).toBe(true)
  })

  it('reports the text issues before the list issues', () => {
    expect(
      ClassifierDraft.issues(ClassifierDraft.empty()).map(issue => issue._tag),
    ).toEqual([
      'MissingName',
      'MissingQuestion',
      'MissingLabel',
      'MissingLabel',
    ])
  })

  it('describes every issue in a sentence', () => {
    const sentences = Array.map(
      [
        ClassifierDraft.Issue.MissingName(),
        ClassifierDraft.Issue.MissingQuestion(),
        ClassifierDraft.Issue.TooFewOptions({ kind: 'Choice', minimum: 2 }),
        ClassifierDraft.Issue.TooManyLevels({ maximum: 5 }),
        ClassifierDraft.Issue.MissingLabel({ kind: 'Score', index: 0 }),
        ClassifierDraft.Issue.DuplicateLabel({
          kind: 'Choice',
          index: 1,
          label: 'x',
        }),
      ],
      ClassifierDraft.describeIssue,
    )

    expect(sentences).toEqual([
      'Give the classifier a name.',
      'Write the question.',
      'Add at least 2 options.',
      'A scale has at most 5 levels.',
      'Level 1 needs a label.',
      '"x" is used twice.',
    ])
  })
})

describe('warnings', () => {
  it('flags a catch-all label of the selected list, in any case', () => {
    const draft: Draft = {
      ...choiceDraft,
      options: [option('soporte'), option('Otro'), option(' other ')],
    }

    expect(ClassifierDraft.warnings(draft)).toEqual([
      ClassifierDraft.Warning.CatchAllLabel({
        kind: 'Choice',
        index: 1,
        label: 'Otro',
      }),
      ClassifierDraft.Warning.CatchAllLabel({
        kind: 'Choice',
        index: 2,
        label: ' other ',
      }),
    ])
  })

  it('has none for plain labels, for the unselected lists or for a yes/no', () => {
    const catchAll = [option('otro'), option('none')]

    expect(ClassifierDraft.warnings(choiceDraft)).toEqual([])
    expect(
      ClassifierDraft.warnings({
        ...choiceDraft,
        kind: 'Score',
        levels: catchAll,
      }),
    ).toHaveLength(2)
    expect(
      ClassifierDraft.warnings({ ...choiceDraft, levels: catchAll }),
    ).toEqual([])
    expect(
      ClassifierDraft.warnings({
        ...choiceDraft,
        kind: 'YesNo',
        options: catchAll,
      }),
    ).toEqual([])
  })

  it('describes a warning with the label', () => {
    expect(
      ClassifierDraft.describeWarning(
        ClassifierDraft.Warning.CatchAllLabel({
          kind: 'Choice',
          index: 0,
          label: 'otro',
        }),
      ),
    ).toContain('"otro" reads as a catch-all')
  })
})

describe('toKind', () => {
  it('trims the labels and descriptions of a choice and leaves an empty description out', () => {
    const draft: Draft = {
      ...choiceDraft,
      options: [option('  uno ', '  descrito  '), option('dos', '   ')],
    }

    expect(ClassifierDraft.toKind(draft)).toEqual(
      Kind.Choice({
        options: [
          { label: 'uno', maybeDescription: Option.some('descrito') },
          { label: 'dos', maybeDescription: Option.none() },
        ],
      }),
    )
  })

  it('builds a scale from the levels, not from the options', () => {
    const draft: Draft = {
      ...scaleOf(2),
      options: [option('ignorada'), option('también')],
      levels: [option(' baja ', 'poco'), option('alta')],
    }

    expect(ClassifierDraft.toKind(draft)).toEqual(
      Kind.Score({
        levels: [
          { label: 'baja', maybeDescription: Option.some('poco') },
          { label: 'alta', maybeDescription: Option.none() },
        ],
      }),
    )
  })

  it('builds a yes/no from the trimmed texts, an empty one as None', () => {
    expect(
      ClassifierDraft.toKind({
        ...choiceDraft,
        kind: 'YesNo',
        yes: '  pide algo ',
        no: '  ',
      }),
    ).toEqual(
      Kind.YesNo({
        maybeYes: Option.some('pide algo'),
        maybeNo: Option.none(),
      }),
    )
  })
})

describe('toClassifier', () => {
  it('starts a new classifier at version 1, stamped with the time given', () => {
    expect(
      ClassifierDraft.toClassifier(choiceDraft, 'new', Option.none(), 1234),
    ).toEqual({
      id: 'new',
      name: 'Área',
      question: '¿A qué área corresponde message?',
      kind: ClassifierDraft.toKind(choiceDraft),
      isEnabled: true,
      showsInChat: true,
      hue: ClassifierColor.pick('new', []),
      version: 1,
      updatedAt: 1234,
    })
  })

  it('picks the hue of a new classifier away from the hues taken', () => {
    const taken = [120, 240]
    const saved = ClassifierDraft.toClassifier(
      choiceDraft,
      'new',
      Option.none(),
      1,
      taken,
    )

    expect(saved.hue).toBe(ClassifierColor.pick('new', taken))
    Array.forEach(taken, hue =>
      expect(Math.abs(saved.hue - hue)).toBeGreaterThanOrEqual(40),
    )
    expect(Number.isInteger(saved.hue)).toBe(true)
    expect(saved.hue >= 5 && saved.hue <= 44).toBe(false)
  })

  it('picks the hue of a new classifier from its id alone when nothing is taken', () => {
    const saved = ClassifierDraft.toClassifier(
      choiceDraft,
      'new',
      Option.none(),
      1,
    )

    expect(saved.hue).toBe(ClassifierColor.pick('new', []))
    expect(Object.keys(saved)).not.toContain('answerHues')
  })

  it('keeps the hue of an existing classifier, whatever the hues taken', () => {
    const kept = ClassifierDraft.toClassifier(
      choiceDraft,
      existing.id,
      Option.some(existing),
      1,
      [existing.hue, 10, 90, 150],
    )
    const edited = ClassifierDraft.toClassifier(
      ClassifierDraft.setQuestion(choiceDraft, '¿Otra pregunta?'),
      existing.id,
      Option.some(existing),
      1,
    )

    expect(kept.hue).toBe(existing.hue)
    expect(edited.hue).toBe(existing.hue)
    expect(Object.keys(kept)).not.toContain('answerHues')
    expect(ClassifierColor.answerHue(edited, 'soporte')).toBe(
      ClassifierColor.answerHue(existing, 'soporte'),
    )
  })

  it('does not bump the version when only the hue differs', () => {
    const recoloured: Classifier = { ...existing, hue: 300 }
    const saved = ClassifierDraft.toClassifier(
      choiceDraft,
      existing.id,
      Option.some(recoloured),
      1,
    )

    expect(saved.hue).toBe(300)
    expect(saved.version).toBe(existing.version)
  })

  it('trims the name and the question', () => {
    const draft = ClassifierDraft.setQuestion(
      ClassifierDraft.setName(choiceDraft, '  Área  '),
      '\n ¿Qué área? ',
    )
    const saved = ClassifierDraft.toClassifier(draft, 'x', Option.none(), 0)

    expect(saved.name).toBe('Área')
    expect(saved.question).toBe('¿Qué área?')
  })

  it('keeps the version of an existing classifier whose definition is the same', () => {
    const saved = ClassifierDraft.toClassifier(
      choiceDraft,
      existing.id,
      Option.some(existing),
      999,
    )

    expect(saved.version).toBe(3)
    expect(saved.updatedAt).toBe(999)
  })

  it('keeps the version when only the name, the flags or an untrimmed space changed', () => {
    const draft = ClassifierDraft.setShowsInChat(
      ClassifierDraft.setName(choiceDraft, 'Otro nombre'),
      false,
    )

    expect(
      ClassifierDraft.toClassifier(
        { ...draft, question: `  ${draft.question} ` },
        existing.id,
        Option.some(existing),
        1,
      ),
    ).toMatchObject({ name: 'Otro nombre', showsInChat: false, version: 3 })
  })

  it('bumps the version when the question changed', () => {
    const draft = ClassifierDraft.setQuestion(choiceDraft, '¿Otra pregunta?')

    expect(
      ClassifierDraft.toClassifier(draft, existing.id, Option.some(existing), 1)
        .version,
    ).toBe(4)
  })

  it('bumps the version when the kind changed', () => {
    const draft = ClassifierDraft.selectKind(choiceDraft, 'YesNo')

    expect(
      ClassifierDraft.toClassifier(
        draft,
        existing.id,
        Option.some(existing),
        1,
      ),
    ).toMatchObject({ version: 4, kind: { _tag: 'YesNo' } })
  })

  it('bumps the version when an option changed', () => {
    const draft = ClassifierDraft.setLabel(choiceDraft, 'Choice', 1, 'ventas')

    expect(
      ClassifierDraft.toClassifier(draft, existing.id, Option.some(existing), 1)
        .version,
    ).toBe(4)
  })
})

describe('changesDefinition', () => {
  it('is false for the draft of the classifier itself and for a name or flag change', () => {
    const draft = ClassifierDraft.fromClassifier(existing)

    expect(ClassifierDraft.changesDefinition(draft, existing)).toBe(false)
    expect(
      ClassifierDraft.changesDefinition(
        ClassifierDraft.setEnabled(
          ClassifierDraft.setName(draft, 'Nuevo'),
          false,
        ),
        existing,
      ),
    ).toBe(false)
  })

  it('is true when the question, the kind or an option changed', () => {
    const draft = ClassifierDraft.fromClassifier(existing)

    expect(
      ClassifierDraft.changesDefinition(
        ClassifierDraft.setQuestion(draft, 'otra'),
        existing,
      ),
    ).toBe(true)
    expect(
      ClassifierDraft.changesDefinition(
        ClassifierDraft.selectKind(draft, 'Score'),
        existing,
      ),
    ).toBe(true)
    expect(
      ClassifierDraft.changesDefinition(
        ClassifierDraft.setDescription(draft, 'Choice', 0, 'otra cosa'),
        existing,
      ),
    ).toBe(true)
  })
})
