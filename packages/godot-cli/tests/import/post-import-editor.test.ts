// With an editor open, which owns the import cache, godot-cli edits none of its files for a changed
// post-import script: import and the gate's refresh leave it pending, naming the headless import.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect } from 'vitest'

import { importProject } from '../../src/engine/godot.ts'
import { refreshStaleImports } from '../../src/import/cache-refresh.ts'
import { changedPostImportScripts } from '../../src/import/post-import-scripts.ts'
import { withProcfs } from '../support/fixtures.ts'
import { postImportEditor, postImportScript as script } from '../support/post-import-fixture.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
const onClose = (close: () => void) => {
  cleanup.push(close)
}

/**
 * Every import file of the checkout and its cache, by path, with its contents.
 * @param root - The root folder.
 * @returns Every import file of the checkout and its cache, by path, with its contents.
 */
function importFiles(root: string): Record<string, string> {
  const paths = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    (path) => path.endsWith('.import') || path.startsWith(join('.godot', 'imported') + '/'),
  )
  return Object.fromEntries(
    paths.flatMap((path) => {
      try {
        return [[path, readFileSync(join(root, path), 'utf8')]]
      } catch {
        return []
      }
    }),
  )
}

withProcfs(
  'with an editor open, import leaves a changed post-import script pending, naming the headless import, and edits no import file',
  async () => {
    const { root, ws, ctx } = await postImportEditor(onClose)
    const before = importFiles(root)
    const report = await importProject(ctx)
    expect(report).toMatchObject({ skipped: true, pendingPostImportScripts: [script] })
    expect(report).toHaveProperty('next', expect.stringContaining('godot-cli import') as unknown)
    expect(importFiles(root)).toEqual(before)
    expect(changedPostImportScripts(ws).map((change) => change.script)).toEqual([script])
  },
)

withProcfs(
  'with an unreachable open editor, the gate reports known hook drift before calling MCP',
  async () => {
    const { root, ws, f, ctx } = await postImportEditor(onClose)
    const before = importFiles(root)
    const offline = { ...ctx, env: f.env({ FAKE_FAIL: 'editor_refresh' }) }
    const error = await refreshStaleImports(offline, 1000).catch((e: unknown) => e)
    expect(error).toMatchObject({
      code: 'STALE_IMPORTS',
      details: {
        assets: expect.arrayContaining(['walk.fbx', 'art/idle.fbx']) as unknown,
        postImportScripts: [script],
      },
    })
    expect(String(error)).toContain('godot-cli import')
    expect(existsSync(f.mcpLog)).toBe(false)
    expect(importFiles(root)).toEqual(before)
    expect(changedPostImportScripts(ws)).not.toEqual([])
  },
)
