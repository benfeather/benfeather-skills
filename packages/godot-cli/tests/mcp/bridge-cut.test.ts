// mcp call when the relay ends without a full report: each way it can be cut short is
// MCP_TRANSPORT_FAILED, naming why. The relay's process is faked at run, as a fake editor can't
// host the toolkit: it ends as the real process does, so godotCall's own error codes reach the call.
import { writeFileSync } from 'node:fs'

import { ToolError, type ProcessResult } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, vi } from 'vitest'

import { editorProject } from '../support/editor-project.ts'
import { humanEditor } from '../support/fakes.ts'
import { inProcess } from '../support/in-process.ts'
import { withProcfs } from '../support/fixtures.ts'

/**
 * How the fake relay's process ends: killed before it reports, cancelled, out of memory, past its
 * timeout, stopped by a bare string or value, or after a report it garbled or left unexplained.
 */
type ProcessEnd =
  | 'killed'
  | 'aborted'
  | 'over-memory'
  | 'timed out'
  | 'stopped by hand'
  | 'stopped'
  | 'garbled'
  | 'unexplained'
let end: ProcessEnd = 'killed'

/**
 * The relay's process for one session, which ends without a full report.
 * @param command - The command.
 * @returns The relay's process for one session, which ends without a full report.
 */
function fakeRelay(command: readonly string[]): ProcessResult {
  const result = { command, output: '', log: null, timedOut: false }
  const report = command[3] ?? ''
  if (end === 'killed') return { ...result, exitCode: 137 }
  if (end === 'timed out') return { ...result, exitCode: 143, timedOut: true }
  if (end === 'garbled') writeFileSync(report, '{ "ok": tru')
  if (end === 'unexplained') writeFileSync(report, JSON.stringify({ ok: false, results: [] }))
  if (end === 'garbled' || end === 'unexplained') return { ...result, exitCode: 0 }
  if (end === 'over-memory') throw new ToolError('MEMORY_LIMIT', 'The relay used too much memory.')
  // oxlint-disable-next-line typescript/only-throw-error, eslint/no-throw-literal -- what a caller that throws a bare value leaves
  if (end === 'stopped by hand') throw 'stopped by hand'
  // oxlint-disable-next-line typescript/only-throw-error, eslint/no-throw-literal -- what a caller that throws a bare value leaves
  if (end === 'stopped') throw { stopped: true }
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
  ['timed out', 'timed out'],
  ['stopped by hand', 'stopped by hand'],
  ['stopped', 'The run was stopped'],
  ['garbled', 'wrote no report'],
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

withProcfs('a relay that reports a failure without saying why is MCP_TOOL_FAILED', async () => {
  end = 'unexplained'
  const { root, f } = editorProject((close) => {
    cleanup.push(close)
  })
  await humanEditor(f, root)
  const calls = [{ name: 'editor_refresh', arguments: {} }]
  const result = await inProcess(root, 'mcp call', { calls }, f.env())
  expect(result.error).toMatchObject({ code: 'MCP_TOOL_FAILED', message: 'MCP call failed.' })
})
