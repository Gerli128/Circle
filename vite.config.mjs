import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('./web', import.meta.url))

export default defineConfig({
  root,
  envDir: '..',
  build: { outDir: '../dist', emptyOutDir: true },
  server: { fs: { allow: [fileURLToPath(new URL('.', import.meta.url))] } },
})
