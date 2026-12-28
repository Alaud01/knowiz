import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import ts from 'typescript'

const main = resolve(import.meta.dirname, '../src/main')
const compiled = new Map()

export function loadModule(file, mocks = {}, proc = process) {
  const modules = new Map()

  function load(path) {
    if (modules.has(path)) return modules.get(path)
    const exports = {}
    modules.set(path, exports)
    const require = createRequire(path)
    const dependency = name => {
      if (Object.hasOwn(mocks, name)) return mocks[name]
      if (name.startsWith('.') || name.startsWith('@shared/') || name.startsWith('@/')) {
        const base = name.startsWith('.') ? resolve(dirname(path), name)
          : name.startsWith('@/') ? resolve(main, '../renderer/src', name.slice(2)) : resolve(main, '../shared', name.slice(8))
        for (const candidate of [base + '.ts', base + '.tsx', base + '/index.ts']) {
          if (existsSync(candidate)) return load(candidate)
        }
      }
      return require(name)
    }
    if (!compiled.has(path)) {
      const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
        fileName: path,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
      })
      compiled.set(path, new Function('exports', 'require', 'process', '__dirname', outputText))
    }
    compiled.get(path)(exports, dependency, proc, '/app/out/main')
    return exports
  }

  return load(resolve(main, file))
}

export function tempDir(t) {
  const dir = mkdtempSync(resolve(tmpdir(), 'knowiz test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
