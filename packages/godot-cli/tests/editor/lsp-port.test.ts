// The language server port the checkout's open editor was started with.
import { afterEach, expect, it } from 'vitest'

import { editorLspPort } from '../../src/core/editors.ts'
import { editorProject } from '../support/editor-project.ts'
import { fakeEditor } from '../support/fake-engine.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it("the language server port is read from the checkout's open editor's --lsp-port", async () => {
  const { root } = editorProject((close) => {
    cleanup.push(close)
  })
  expect(editorLspPort(root)).toBeNull()
  cleanup.push(await fakeEditor(root, ['--lsp-port', '6123']))
  expect(editorLspPort(root)).toBe(6123)
})
