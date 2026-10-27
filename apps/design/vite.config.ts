import { defineConfig } from 'vite'

import { markdown } from '@foldkit/markdown/vite'
import { foldkit } from '@foldkit/vite-plugin'
import tailwindcss from '@tailwindcss/vite'

import { islandAttributes } from './src/islands.ts'

export default defineConfig({
  plugins: [tailwindcss(), foldkit(), markdown({ islands: islandAttributes })],
  optimizeDeps: {
    entries: ['src/entry.ts'],
  },
})
