// The language server port the checkout's open editor was started with.
import { spawn } from 'node:child_process'

import { afterEach, expect } from 'vitest'

import { editorLspPort } from '../../src/core/editors.ts'
import { editorProject } from '../support/editor-project.ts'
import { poll, withProcfs } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

withProcfs(
  "the language server port is read from the checkout's open editor's --lsp-port",
  async () => {
    const { root } = editorProject((close) => {
      cleanup.push(close)
    })
    expect(editorLspPort(root)).toBeNull()
    const editor = spawn(
      'sh',
      ['-c', 'sleep 30; true', 'godot', '--editor', '--path', root, '--lsp-port', '6123'],
      { argv0: 'godot', stdio: 'ignore' },
    )
    cleanup.push(() => {
      editor.kill('SIGKILL')
    })
    await poll(() => editorLspPort(root) !== null)
    expect(editorLspPort(root)).toBe(6123)
  },
)
