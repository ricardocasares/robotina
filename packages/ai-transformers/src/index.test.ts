import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { assert, describe, it } from '@effect/vitest'

/**
 * The root entry is what a page imports, and Transformers.js has top-level
 * side effects a bundler cannot drop, so one module on the root entry's
 * import graph that loads the runtime puts ONNX Runtime into every page
 * bundle. These tests walk the value imports of each entry and keep the
 * runtime on the `engine` entry only.
 */

const runtimePackages = /^@huggingface\//

/** A re-export or import statement starts on this line. */
const startsStatement = /^(import\b|export\s+(\*|\{|type\s*[*{]))/
/** Type-only statements are erased by the compiler and bundle nothing. */
const typeOnly = /^(import|export)\s+type\b/
const fromSpecifier = /\bfrom\s+'([^']+)'/
const bareImport = /^import\s+'([^']+)'/

/** The specifiers a module imports at runtime (`import`, `export … from`). */
const valueImports = (source: string): ReadonlyArray<string> => {
  const lines = source.split('\n')
  const specifiers: Array<string> = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (!startsStatement.test(line)) continue
    const bare = bareImport.exec(line)
    if (bare?.[1] !== undefined) {
      specifiers.push(bare[1])
      continue
    }
    let statement = line
    let j = i
    while (!fromSpecifier.test(lines[j] ?? '') && j < lines.length - 1) {
      j++
      statement += '\n' + (lines[j] ?? '')
    }
    const from = fromSpecifier.exec(lines[j] ?? '')
    i = j
    if (from?.[1] !== undefined && !typeOnly.test(statement)) {
      specifiers.push(from[1])
    }
  }
  return specifiers
}

const resolveModule = (importer: string, specifier: string): string => {
  const base = resolve(dirname(importer), specifier)
  for (const candidate of [base + '.ts', resolve(base, 'index.ts')]) {
    try {
      readFileSync(candidate)
      return candidate
    } catch {
      // try the next form
    }
  }
  throw new Error(`cannot resolve ${specifier} from ${importer}`)
}

/** Every `importer → package` edge on the entry's graph that loads the runtime. */
const runtimeEdges = (entry: string): ReadonlyArray<string> => {
  const seen = new Set<string>()
  const queue = [entry]
  const edges: Array<string> = []
  while (queue.length > 0) {
    const file = queue.shift() ?? ''
    if (seen.has(file)) continue
    seen.add(file)
    for (const specifier of valueImports(readFileSync(file, 'utf8'))) {
      if (specifier.startsWith('.')) {
        queue.push(resolveModule(file, specifier))
      } else if (runtimePackages.test(specifier)) {
        edges.push(`${file.slice(here.length + 1)} → ${specifier}`)
      }
    }
  }
  return edges
}

const here = dirname(new URL(import.meta.url).pathname)

describe('entries', () => {
  it('the root entry never loads the Transformers.js runtime', () => {
    assert.deepStrictEqual(runtimeEdges(resolve(here, 'index.ts')), [])
  })

  it('the engine entry is where the runtime loads', () => {
    assert.isAbove(runtimeEdges(resolve(here, 'engine.ts')).length, 0)
  })

  it('the walker sees through multi-line and type-only statements', () => {
    const source = [
      "import type { A } from './erased'",
      "import { B } from './kept'",
      'export {',
      '  C,',
      "} from './also-kept'",
      "export type { D } from './erased-too'",
      "import './side-effect'",
      "export * as E from './namespace'",
    ].join('\n')
    assert.deepStrictEqual(valueImports(source), [
      './kept',
      './also-kept',
      './side-effect',
      './namespace',
    ])
  })
})
