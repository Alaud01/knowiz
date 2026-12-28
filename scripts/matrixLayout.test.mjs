import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadModule } from './test-support.mjs'

const { fitColumns, formatCell } = loadModule('../renderer/src/lib/matrixLayout.ts')

test('Matrix fits complete desktop columns and leaves narrow layouts scrollable', () => {
  const defaults = ['tldr', 'studyType', 'methods', 'algorithms', 'datasets', 'findings', 'limitations']
  for (const ids of [defaults, ['methods', 'custom-1'], ['custom-2'], []]) {
    for (let width = 970; width <= 1920; width++) {
      const sizes = fitColumns(width, ids)
      assert.equal(sizes.length, ids.length + 1)
      let edge = 0
      assert.ok(sizes.some(size => (edge += size) === width))
      if (ids === defaults) assert.ok(sizes[1] > sizes[2])
    }
  }
  const [paper, summary] = fitColumns(400, ['tldr'])
  assert.ok(paper < 400 && paper + summary > 400)
})

test('Only structured list fields split on the separator', () => {
  assert.equal(formatCell('methods', 'A · B'), 'A\nB')
  assert.equal(formatCell('custom-1', 'A · B'), 'A · B')
  assert.equal(formatCell('tldr', 'A · B'), 'A · B')
  assert.equal(formatCell('datasets'), '—')
})
