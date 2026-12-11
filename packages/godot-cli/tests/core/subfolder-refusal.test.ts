// A project in a subfolder of its repository: hooks install, scratch worktrees and the import seed
// refuse it by name (PROJECT_IN_SUBFOLDER), as does verify --staged, and setup goes on without the
// hooks.
import { existsSync, readFileSync, realpathSync, utimesSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { fakes } from '../support/fakes.ts'
import { inNamespace, inSubfolder, projectFolderName, useFixtures } from '../support/fixtures.ts'
import { ageSources, importBase, importFile, importedAssets } from '../support/import-fixture.ts'
import { inProcess } from '../support/in-process.ts'

const fixture = useFixtures()
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/**
 * A subfolder project's repository, its project folder, and a fake Godot's environment.
 * @param files - The files.
 * @returns A subfolder project's repository, its project folder, and a fake Godot's environment.
 */
function subfolderProject(files: Readonly<Record<string, string>> = {}) {
  const f = fixture(inSubfolder({ '.gitignore': '.tmp/\n.godot/\n.mcp.json\n', ...files }))
  const fake = fakes()
  cleanup.push(fake.close)
  return { f, project: join(realpathSync(f.ws.root), projectFolderName), env: fake.env() }
}

it('hooks install refuses a subfolder project by name, writing no hook', async () => {
  const { f, project, env } = subfolderProject()
  const result = await inProcess(project, 'hooks install', {}, env)
  expect(result.error?.code).toBe('PROJECT_IN_SUBFOLDER')
  expect(result.error?.message).toContain(projectFolderName)
  expect(existsSync(join(f.ws.commonDir, 'hooks/pre-commit'))).toBe(false)
})

it('worktree add refuses a subfolder project by name, checking nothing out', async () => {
  const { f, project, env } = subfolderProject()
  const result = await inProcess(project, 'worktree add', { ref: 'HEAD' }, env)
  expect(result.error?.code).toBe('PROJECT_IN_SUBFOLDER')
  expect(git(f.ws.root, ['worktree', 'list', '--porcelain']).match(/^worktree /gmu)).toHaveLength(1)
})

it('verify --staged refuses a subfolder project before setting any edit aside', async () => {
  const { f, project, env } = subfolderProject({ [`${projectFolderName}/notes.md`]: 'committed\n' })
  f.write(`${projectFolderName}/notes.md`, 'staged\n')
  git(f.ws.root, ['add', `${projectFolderName}/notes.md`])
  f.write(`${projectFolderName}/notes.md`, 'unstaged\n')
  git(f.ws.root, ['config', 'diff.relative', 'true'])
  const result = await inProcess(project, 'verify', { staged: true, noGodot: true }, env)
  expect(result.error?.code).toBe('PROJECT_IN_SUBFOLDER')
  expect(readFileSync(join(project, 'notes.md'), 'utf8')).toBe('unstaged\n')
})

inNamespace(
  'setup of a subfolder project installs no hooks, saying why, and still imports',
  async () => {
    const { f, project, env } = subfolderProject()
    const result = await inProcess(project, 'setup', {}, env)
    expect(result).toMatchObject({
      error: null,
      data: {
        hooks: { installed: false, code: 'PROJECT_IN_SUBFOLDER' },
        import: { imported: true },
      },
    })
    expect(existsSync(join(f.ws.commonDir, 'hooks/pre-commit'))).toBe(false)
  },
)

inNamespace(
  "a subfolder project's import is never seeded from another checkout's complete cache",
  async () => {
    const asset = { source: 'model.glb', ext: 'scn', bytes: 'model', cached: 'model' }
    const { f, project, env } = subfolderProject({
      [asset.source]: asset.bytes,
      [`${asset.source}.import`]: importFile(asset.source, asset.ext),
    })
    const cache = Object.entries(importedAssets([asset])).filter(([path]) =>
      path.startsWith('.godot/'),
    )
    for (const [path, text] of cache) f.write(`${projectFolderName}/${path}`, text)
    f.write(`${projectFolderName}/.godot/global_script_class_cache.cfg`, 'list=[]\n')
    f.write(`${projectFolderName}/.godot/uid_cache.bin`, 'cached uids')
    ageSources(project, [asset])
    const importedAt = new Date('2026-02-01T00:00:00Z')
    utimesSync(join(project, `${importBase(asset.source)}.md5`), importedAt, importedAt)
    const linked = join(realpathSync(f.ws.root), '.tmp/linked')
    git(f.ws.root, ['worktree', 'add', '--quiet', '--detach', linked, 'HEAD'])
    const result = await inProcess(join(linked, projectFolderName), 'setup', {}, env)
    expect(result.error).toBeNull()
    expect(result.data).not.toHaveProperty('import.seededFrom')
  },
)
