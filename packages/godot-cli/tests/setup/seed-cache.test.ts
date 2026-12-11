import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect } from 'vitest'
import { z } from 'zod'

import { fakes } from '../support/fakes.ts'
import { inNamespace, useFixtures } from '../support/fixtures.ts'
import { ageSources, importBase, importFile, importedAssets } from '../support/import-fixture.ts'
import { inProcess } from '../support/in-process.ts'

const fixture = useFixtures()
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const asset = { source: 'model.glb', ext: 'scn', bytes: 'model', cached: 'model' }
const entry = `${importBase(asset.source)}.md5`

/**
 * A committed asset, its ignored import cache, and a fresh linked worktree.
 * @returns A committed asset, its ignored import cache, and a fresh linked worktree.
 */
function worktrees() {
  const files = importedAssets([asset])
  const donor = fixture({
    '.gitignore': '.tmp/\n.godot/\n.mcp.json\n',
    'project.godot': 'config_version=5\n',
    [asset.source]: asset.bytes,
    [`${asset.source}.import`]: importFile(asset.source, asset.ext),
  })
  for (const [path, text] of Object.entries(files))
    if (path.startsWith('.godot/')) donor.write(path, text)
  donor.write('.godot/global_script_class_cache.cfg', 'list=[]\n')
  donor.write('.godot/uid_cache.bin', 'cached uids')
  donor.write('.godot/editor/editor_layout.cfg', 'editor layout')
  ageSources(donor.ws.root, [asset])
  const importedAt = new Date('2026-02-01T00:00:00Z')
  utimesSync(join(donor.ws.root, entry), importedAt, importedAt)

  const root = join(donor.ws.state, 'fresh worktree')
  git(donor.ws.root, ['worktree', 'add', '--quiet', '--detach', root, 'HEAD'])
  const fake = fakes()
  cleanup.push(fake.close)
  return {
    donor,
    root,
    setup: () => inProcess(root, 'setup', {}, fake.env({ CLAUDE_CODE_REMOTE: 'true' })),
    importLog: fake.godotLog,
    env: fake.env({ CLAUDE_CODE_REMOTE: 'true' }),
  }
}

inNamespace('setup revalidates a same-commit worktree cache on its first import', async () => {
  const { donor, root, setup, importLog } = worktrees()
  expect(await setup()).toMatchObject({
    error: null,
    data: { import: { seededFrom: donor.ws.root, attempts: 1 } },
  })
  expect(readFileSync(importLog, 'utf8').trim()).toBe('import')
  for (const path of [
    entry,
    `${importBase(asset.source)}.scn`,
    '.godot/global_script_class_cache.cfg',
    '.godot/uid_cache.bin',
    '.godot/editor/filesystem_cache10',
  ])
    expect(readFileSync(join(root, path), 'utf8')).toBe(
      readFileSync(join(donor.ws.root, path), 'utf8'),
    )
  expect(existsSync(join(root, '.godot/editor/editor_layout.cfg'))).toBe(false)
  writeFileSync(join(root, '.godot/uid_cache.bin'), 'revalidated uids')
  expect(readFileSync(join(donor.ws.root, '.godot/uid_cache.bin'), 'utf8')).toBe('cached uids')
})

// A seed's .md5 times are another checkout's, so they never stand in for a hash (#410).
inNamespace(
  "setup reimports a seeded source changed before the seed's import, as the seed's times show nothing",
  async () => {
    const { donor, root, setup } = worktrees()
    writeFileSync(join(root, asset.source), 'model v2')
    ageSources(root, [asset])
    expect(await setup()).toMatchObject({
      error: null,
      data: { import: { seededFrom: donor.ws.root } },
    })
    // Invalidated for the reimport, which the fake engine never writes back.
    expect(existsSync(join(root, entry))).toBe(false)
    expect(existsSync(join(root, '.godot/godot_cli_cache_origin'))).toBe(false)
  },
)

inNamespace('setup seeds an existing empty cache from a sibling worktree', async () => {
  const { donor, root, setup } = worktrees()
  const sibling = join(donor.ws.state, 'sibling worktree')
  git(donor.ws.root, ['worktree', 'add', '--quiet', '--detach', sibling, 'HEAD'])
  renameSync(join(donor.ws.root, '.godot'), join(sibling, '.godot'))
  mkdirSync(join(root, '.godot'))
  expect(await setup()).toMatchObject({ error: null, data: { import: { seededFrom: sibling } } })
})

inNamespace(
  'setup does a cold import when the complete cache is at a different commit',
  async () => {
    const { donor, root, setup } = worktrees()
    donor.write('README.md', '# Another revision\n')
    git(donor.ws.root, ['commit', '-qam', 'Another revision'])
    const result = await setup()
    expect(result).toMatchObject({ error: null, data: { import: { imported: true } } })
    expect(result.data).not.toHaveProperty('import.seededFrom')
    expect(existsSync(join(root, entry))).toBe(false)
  },
)

inNamespace.each(['.godot/editor/filesystem_cache10', `${importBase(asset.source)}.scn`])(
  'setup skips a donor cache missing %s',
  async (missing) => {
    const { donor, root, setup } = worktrees()
    rmSync(join(donor.ws.root, missing))
    const result = await setup()
    expect(result).toMatchObject({ error: null, data: { import: { imported: true } } })
    expect(result.data).not.toHaveProperty('import.seededFrom')
    expect(existsSync(join(root, '.godot/uid_cache.bin'))).toBe(false)
  },
)

inNamespace('setup keeps an existing non-empty .godot cache', async () => {
  const { root, setup } = worktrees()
  mkdirSync(join(root, '.godot'))
  const uid = join(root, '.godot/uid_cache.bin')
  writeFileSync(uid, 'own uids')
  const result = await setup()
  expect(result).toMatchObject({ error: null, data: { import: { imported: true } } })
  expect(result.data).not.toHaveProperty('import.seededFrom')
  expect(readFileSync(uid, 'utf8')).toBe('own uids')
  expect(existsSync(join(root, '.godot/editor/filesystem_cache10'))).toBe(false)
})

inNamespace(
  'worktree add revalidates a same-commit seed when the scratch cache is empty',
  async () => {
    const { donor, root, env } = worktrees()
    const result = await inProcess(root, 'worktree add', { ref: 'HEAD' }, env)
    expect(result).toMatchObject({ error: null, data: { reused: false } })
    const { path } = z.looseObject({ path: z.string() }).parse(result.data)
    expect(readFileSync(join(path, '.godot/uid_cache.bin'), 'utf8')).toBe('cached uids')
    expect(readFileSync(join(path, '.godot/editor/filesystem_cache10'), 'utf8')).toBe(
      readFileSync(join(donor.ws.root, '.godot/editor/filesystem_cache10'), 'utf8'),
    )
  },
)

inNamespace("setup does a cold import when it can't read the sibling's cache", async () => {
  const { donor, root, setup } = worktrees()
  const unreadable = join(donor.ws.root, '.godot/uid_cache.bin')
  chmodSync(unreadable, 0o000)
  try {
    const result = await setup()
    expect(result).toMatchObject({ error: null, data: { import: { imported: true } } })
    expect(result.data).not.toHaveProperty('import.seededFrom')
    expect(existsSync(join(root, '.godot/godot_cli_cache_origin'))).toBe(false)
  } finally {
    chmodSync(unreadable, 0o644)
  }
})
