// mcp call when the relay ends without a full report: each way it can be cut short is
// MCP_TRANSPORT_FAILED, naming why. The relay's process is faked at run, as a fake editor can't
// host the toolkit: it ends as the real process does, so godotCall's own error codes reach the call.
import { ToolError, type ProcessResult } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, vi } from 'vitest'

import { editorProject } from '../support/editor-project.ts'
import { humanEditor } from '../support/fakes.ts'
import { inProcess } from '../support/in-process.ts'
import { withProcfs } from '../support/fixtures.ts'

/** How the fake relay's process ends: killed before it reports, cancelled, or out of memory. */
type ProcessEnd = 'killed' | 'aborted' | 'over-memory'
let end: ProcessEnd = 'killed'

/** The relay's process for one session, which ends before it writes its report. */
function fakeRelay(command: readonly string[]): ProcessResult {
  const result = { command, output: '', log: null, timedOut: false }
  if (end === 'killed') return { ...result, exitCode: 137 }
  if (end === 'over-memory') throw new ToolError('MEMORY_LIMIT', 'The relay used too much memory.')
  throw new DOMException('This operation was aborted', 'AbortError')
}

vi.mock(import('@benfeather-skills/engine-runtime'), async (original) => {
  const actual = await original()
  return {
    ...actual,
    run: vi.fn<typeof actual.run>((command, options) =>
      command[1]?.endsWith('src/workers/mcp.ts') === true
        ? new Promise((resolve) => {
            resolve(fakeRelay(command))
          })
        : actual.run(command, options),
    ),
  }
})

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

withProcfs.each<[ProcessEnd, string]>([
  ['killed', 'wrote no report'],
  ['aborted', 'aborted'],
  ['over-memory', 'too much memory'],
])('a relay %s before its report is MCP_TRANSPORT_FAILED naming why', async (how, why) => {
  end = how
  const { root, f } = editorProject((close) => {
    cleanup.push(close)
  })
  await humanEditor(f, root)
  const calls = [{ name: 'editor_refresh', arguments: {} }]
  const result = await inProcess(root, 'mcp call', { calls }, f.env())
  expect(result.error?.code).toBe('MCP_TRANSPORT_FAILED')
  expect(result.error?.message).toContain(why)
})
