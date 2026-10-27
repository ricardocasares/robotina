import { Schema } from 'effect'

/**
 * The directives a component page may use in its `page.md`:
 *
 *   ::Demo{name="basic"}   renders the demo of that name from the page's demo.ts
 *   ::Source               renders the page's demo.ts verbatim in a disclosure
 *
 * Declared once here so the Vite plugin validates every directive at build time
 * and the page view types its attributes.
 */
export const islandAttributes = {
  Demo: Schema.Struct({ name: Schema.String }),
  Source: Schema.Struct({}),
}
