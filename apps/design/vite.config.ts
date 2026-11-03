import { defineConfig } from 'vite'

import { markdown } from '@foldkit/markdown/vite'
import { foldkit } from '@foldkit/vite-plugin'
import tailwindcss from '@tailwindcss/vite'

import { islandAttributes } from './src/islands.ts'

export default defineConfig({
  plugins: [tailwindcss(), foldkit(), markdown({ islands: islandAttributes })],
  server: {
    // `bun dev` serves the site through portless, which names it
    // `design.local` on the LAN, or `<branch>.design.local` in a git
    // worktree (`.localhost` is allowed by default).
    allowedHosts: ['.design.local'],
  },
  optimizeDeps: {
    entries: ['src/entry.ts'],
  },
})
