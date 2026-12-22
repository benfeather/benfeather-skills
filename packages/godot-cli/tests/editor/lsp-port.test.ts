// The language server port the checkout's open editor was started with.
import { spawn } from 'node:child_process'

import { afterEach, expect, it } from 'vitest'

import { editorLspPort } from '../../src/core/editors.ts'
import { editorProject } from '../support/editor-project.ts'
import { until } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it("the language server port is read from the checkout's open editor's --lsp-port", async () => {
  const { root } = editorProject((close) => {
    cleanup.push(close)
  })
  expect(editorLspPort(root)).toBeNull()
  const editor = spawn(
    'sh',
    ['-c', 'sleep 600; true', 'godot', '--editor', '--path', root, '--lsp-port', '6123'],
    { argv0: 'godot', stdio: 'ignore' },
  )
  cleanup.push(() => {
    editor.kill('SIGKILL')
  })
  await until(() => editorLspPort(root) !== null)
  expect(editorLspPort(root)).toBe(6123)
})
