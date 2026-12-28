import { resolve } from 'node:path'
import { build } from 'vite'

// One cached browser bundle for all briefs. The desktop article and its CSS are
// already in the export, so only mount the interactive parts of the reader.
export async function GET() {
  const renderer = resolve('../src/renderer/src')
  const result = await build({
    configFile: false,
    oxc: { jsx: { development: false } },
    publicDir: false,
    logLevel: 'warn',
    resolve: {
      dedupe: ['react', 'react-dom', 'lucide-react'],
      alias: {
        '@/lib/api': resolve('src/scripts/brief-api.js'),
        '@': renderer,
        '@shared': resolve('../src/shared'),
      },
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      lib: { entry: resolve(renderer, 'exampleBrief.tsx'), formats: ['es'] },
    },
  })
  const bundle = Array.isArray(result) ? result[0] : result
  if (!bundle || !('output' in bundle)) throw new Error('Missing example reader')
  return new Response(bundle.output[0].code, { headers: { 'Content-Type': 'text/javascript' } })
}
