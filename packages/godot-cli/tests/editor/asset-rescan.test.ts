// The gate and an open editor: assets a merge changed are rescanned, and those left stale fail it.
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { afterEach, expect } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { Job } from '../../src/core/jobs.ts'
import { refreshStaleImports } from '../../src/import/cache-refresh.ts'
import { editorProject } from '../support/editor-project.ts'
import { humanEditor, withProcfs } from '../support/fakes.ts'
import { ageSources, importBase, importedAssets, md5Entry } from '../support/import-fixture.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const project = (files: Readonly<Record<string, string>> = {}) =>
  editorProject((close) => {
    cleanup.push(close)
  }, files)

withProcfs(
  'the gate has an open editor rescan assets a merge changed, and fails on those it leaves',
  async () => {
    const hornet = { source: 'hornet.glb', ext: 'scn', bytes: 'hornet v1', cached: 'hornet v1' }
    const { root, f } = project(importedAssets([hornet]))
    ageSources(root, [hornet])
    writeFileSync(join(root, 'hornet.glb'), 'hornet v2')
    await humanEditor(f, root)
    const ws = workspace(root)
    const job = new Job(ws, 'verify', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const ctx = (env: Readonly<Record<string, string>>) => ({
      ws,
      env: f.env(env),
      signal: new AbortController().signal,
      job,
    })
    const error = await refreshStaleImports(ctx({}), 1000).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'STALE_IMPORTS' })
    expect(String(error)).toContain('hornet.glb')
    // A rescan that fails leaves its own error: no class is stale to name.
    const failed = await refreshStaleImports(ctx({ FAKE_FAIL: 'editor_refresh' }), 1000).catch(
      (e: unknown) => e,
    )
    expect(failed).toMatchObject({ code: 'MCP_TOOL_FAILED' })
    // The editor's rescan reimports it.
    const fresh = join(root, '.tmp/fresh')
    mkdirSync(fresh, { recursive: true })
    writeFileSync(join(fresh, `${basename(importBase('hornet.glb'))}.md5`), md5Entry('hornet v2'))
    expect(await refreshStaleImports(ctx({ FAKE_IMPORTS: fresh }), 1000)).toEqual({
      assets: ['hornet.glb'],
    })
    expect(await refreshStaleImports(ctx({}), 1000)).toBeNull()
  },
)
