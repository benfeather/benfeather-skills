import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { fakes } from '../support/fakes.ts'
import { isolation, projectFolderName, useFixtures } from '../support/fixtures.ts'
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
 * A committed asset, its ignored import cache, and a fresh linked worktree; the project lies in
 * `folder` of its repository, its root by default. `root` and `donorProject` are the project's
 * folders in the fresh worktree and the donor checkout.
 */
function worktrees(folder = '') {
  const files = importedAssets([asset])
  const donor = fixture({
    '.gitignore': '.tmp/\n.godot/\n.mcp.json\n',
    [join(folder, 'project.godot')]: 'config_version=5\n',
    [join(folder, asset.source)]: asset.bytes,
    [join(folder, `${asset.source}.import`)]: importFile(asset.source, asset.ext),
  })
  const donorProject = join(donor.ws.root, folder)
  const write = (path: string, text: string) => {
    donor.write(join(folder, path), text)
  }
  for (const [path, text] of Object.entries(files))
    if (path.startsWith('.godot/')) write(path, text)
  write('.godot/global_script_class_cache.cfg', 'list=[]\n')
  write('.godot/uid_cache.bin', 'cached uids')
  write('.godot/editor/editor_layout.cfg', 'editor layout')
  ageSources(donorProject, [asset])
  const importedAt = new Date('2026-02-01T00:00:00Z')
  utimesSync(join(donorProject, entry), importedAt, importedAt)

  const checkout = join(donor.ws.state, 'fresh worktree')
  git(donor.ws.root, ['worktree', 'add', '--quiet', '--detach', checkout, 'HEAD'])
  const root = join(checkout, folder)
  const fake = fakes()
  cleanup.push(fake.close)
  return {
    donor,
    donorProject,
    root,
    setup: () => inProcess(root, 'setup', {}, fake.env({ CLAUDE_CODE_REMOTE: 'true' })),
    importLog: fake.godotLog,
    env: fake.env({ CLAUDE_CODE_REMOTE: 'true' }),
  }
}

it.skipIf(!isolation)(
  'setup revalidates a same-commit worktree cache on its first import',
  async () => {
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
  },
)

it.skipIf(!isolation)(
  "setup seeds a subfolder project from a same-commit worktree's copy of the project",
  async () => {
    const { donorProject, root, setup } = worktrees(projectFolderName)
    expect(await setup()).toMatchObject({
      error: null,
      data: { import: { seededFrom: donorProject } },
    })
    expect(readFileSync(join(root, '.godot/uid_cache.bin'), 'utf8')).toBe('cached uids')
  },
)

it.skipIf(!isolation)('setup seeds an existing empty cache from a sibling worktree', async () => {
  const { donor, root, setup } = worktrees()
  const sibling = join(donor.ws.state, 'sibling worktree')
  git(donor.ws.root, ['worktree', 'add', '--quiet', '--detach', sibling, 'HEAD'])
  renameSync(join(donor.ws.root, '.godot'), join(sibling, '.godot'))
  mkdirSync(join(root, '.godot'))
  expect(await setup()).toMatchObject({ error: null, data: { import: { seededFrom: sibling } } })
})

it.skipIf(!isolation)(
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

it.skipIf(!isolation).each(['.godot/editor/filesystem_cache10', `${importBase(asset.source)}.scn`])(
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

it.skipIf(!isolation)('setup keeps an existing non-empty .godot cache', async () => {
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

it.skipIf(!isolation)(
  'worktree add revalidates a same-commit seed when the scratch cache is empty',
  async () => {
    const { donor, root, env } = worktrees()
    const result = await inProcess(root, 'worktree add', { ref: 'HEAD' }, env)
    expect(result).toMatchObject({ error: null, data: { reused: false } })
    const { path } = result.data as { path: string }
    expect(readFileSync(join(path, '.godot/uid_cache.bin'), 'utf8')).toBe('cached uids')
    expect(readFileSync(join(path, '.godot/editor/filesystem_cache10'), 'utf8')).toBe(
      readFileSync(join(donor.ws.root, '.godot/editor/filesystem_cache10'), 'utf8'),
    )
  },
)
