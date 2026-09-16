import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/bin.ts'],
  format: ['esm'],
  dts: false,
  sourcemap: false,
  clean: true,
  minify: false,
  target: 'node22',
  platform: 'node',
  banner: {
    js: '#!/usr/bin/env node',
  },
})
