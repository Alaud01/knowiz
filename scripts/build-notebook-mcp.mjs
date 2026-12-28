import { build } from 'vite'
import { resolve } from 'node:path'

await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: { '@shared': resolve('src/shared') } },
  build: {
    ssr: 'src/main/chat/externalNotebook.ts',
    outDir: 'dist-mcp',
    emptyOutDir: false,
    rollupOptions: { output: { entryFileNames: 'notebook.mjs' } },
  },
})
