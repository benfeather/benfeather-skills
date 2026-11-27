// What worktree add readies in a scratch worktree, and what it refuses to make one of: the
// project's LFS files, pulled wherever their rule lies, and a commit that holds the project.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { fakes } from '../support/fakes.ts'
import { defined, fixture, inSubfolder, isolation, projectFolderName } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

function project(files: Readonly<Record<string, string>> = {}) {
  const f = fakes()
  const repo = fixture({ 'project.godot': 'config_version=5\n', ...files })
  cleanup.push(f.close, repo.close)
  return { f, root: repo.ws.root }
}

// Without git-lfs there is no LFS checkout to test.
const hasLfs = isolation && Bun.which('git-lfs') !== null

/**
 * Commits an LFS-tracked `a.png` under `folder` of the repository at `root`, its lfs rule in the
 * .gitattributes of `rules` (that folder unless named), with git-lfs's filters as setup installs
 * them but a smudge filter noting whether it was told to skip. Git reads no global or system config
 * here: a filter.lfs.process there, as a system-wide git-lfs install writes, would take precedence
 * over the smudge filter.
 */
function commitLfsFile(f: ReturnType<typeof fakes>, root: string, folder = '', rules = folder) {
  const env = f.env({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' })
  const log = join(f.dir, 'smudge.log')
  git(root, ['config', 'filter.lfs.clean', 'git-lfs clean -- %f'])
  git(root, ['config', 'filter.lfs.required', 'true'])
  git(root, [
    'config',
    'filter.lfs.smudge',
    `sh -c 'echo "skip=\${GIT_LFS_SKIP_SMUDGE:-}" >>${log}; exec git-lfs smudge -- "$1"' _ %f`,
  ])
  writeFileSync(join(root, rules, '.gitattributes'), '*.png filter=lfs diff=lfs merge=lfs -text\n')
  writeFileSync(join(root, folder, 'a.png'), 'png')
  const inRoot = (...args: readonly string[]) => Bun.spawnSync(['git', ...args], { cwd: root, env })
  expect(inRoot('add', '.').exitCode).toBe(0)
  expect(inRoot('commit', '-qm', 'Add an LFS file').exitCode).toBe(0)
  // The clean filter stored a.png as an LFS pointer.
  expect(inRoot('show', `HEAD:${join(folder, 'a.png')}`).stdout.toString()).toContain('git-lfs')
  return { env, log, sha: inRoot('rev-parse', 'HEAD').stdout.toString().trim() }
}

it.skipIf(!hasLfs)(
  'worktree add checks out without smudging LFS files one by one, then fills them in one pull',
  async () => {
    const { f, root } = project()
    const { env, log } = commitLfsFile(f, root)
    const result = await inProcess(root, 'worktree add', { ref: 'HEAD' }, env)
    expect(result.error).toBeNull()
    const path = (result.data as { path: string }).path
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['skip=1'])
    expect(readFileSync(join(path, 'a.png'), 'utf8')).toBe('png')
    expect(git(path, ['status', '--porcelain'])).toBe('')
    git(root, ['worktree', 'remove', '--force', path])
  },
)

/** A subfolder project whose own .gitattributes is the repository's only LFS rule. */
function subfolderLfs() {
  const f = fakes()
  const repo = fixture(inSubfolder())
  cleanup.push(f.close, repo.close)
  const project = join(repo.ws.root, projectFolderName)
  mkdirSync(join(project, '.godot'))
  return { project, ...commitLfsFile(f, repo.ws.root, projectFolderName) }
}

it.skipIf(!hasLfs)(
  'worktree add pulls the LFS files of a subfolder project whose own .gitattributes holds the rule',
  async () => {
    const { project, env } = subfolderLfs()
    const result = await inProcess(project, 'worktree add', { ref: 'HEAD' }, env)
    expect(result.error).toBeNull()
    const path = (result.data as { path: string }).path
    expect(readFileSync(join(path, 'a.png'), 'utf8')).toBe('png')
  },
)

it.skipIf(!hasLfs)(
  "worktree add pulls the LFS files of a project whose rule lies in a folder between it and its repository's root",
  async () => {
    const f = fakes()
    const repo = fixture({ 'games/game/project.godot': 'config_version=5\n' })
    cleanup.push(f.close, repo.close)
    const project = join(repo.ws.root, 'games/game')
    mkdirSync(join(project, '.godot'))
    const { env } = commitLfsFile(f, repo.ws.root, 'games/game', 'games')
    const result = await inProcess(project, 'worktree add', { ref: 'HEAD' }, env)
    expect(result.error).toBeNull()
    const path = (result.data as { path: string }).path
    expect(readFileSync(join(path, 'a.png'), 'utf8')).toBe('png')
  },
)

it.skipIf(!hasLfs)(
  'worktree add finishes the setup of a scratch worktree an earlier run left with LFS pointers',
  async () => {
    const { project, env, sha } = subfolderLfs()
    // What a run that stopped after the checkout leaves: the commit, its LFS files still pointers.
    const checkout = join(project, '.tmp/godot-dev/scratch', sha.slice(0, 10))
    const left = Bun.spawnSync(['git', 'worktree', 'add', '-q', '--detach', checkout, sha], {
      cwd: project,
      env: { ...env, GIT_LFS_SKIP_SMUDGE: '1' },
    })
    expect(left.exitCode).toBe(0)
    const result = await inProcess(project, 'worktree add', { ref: 'HEAD' }, env)
    expect(result.error).toBeNull()
    expect(result.data).toMatchObject({ reused: true })
    const path = (result.data as { path: string }).path
    expect(readFileSync(join(path, 'a.png'), 'utf8')).toBe('png')
  },
)

it('worktree add refuses, every time, a ref from before the project moved into its subfolder', async () => {
  const f = fakes()
  const repo = fixture({ 'project.godot': 'config_version=5\n' })
  cleanup.push(f.close, repo.close)
  const root = repo.ws.root
  mkdirSync(join(root, projectFolderName))
  git(root, ['mv', 'project.godot', `${projectFolderName}/project.godot`])
  git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Move the project'])
  const project = join(root, projectFolderName)
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await inProcess(project, 'worktree add', { ref: 'HEAD~1' }, f.env())
    expect(result.error?.code).toBe('INVALID_ARGUMENT')
    expect(result.error?.message).toContain('HEAD~1')
    expect(result.error?.message).toContain(`${projectFolderName}/project.godot`)
  }
  expect(existsSync(join(project, '.tmp/godot-dev/scratch'))).toBe(false)
})

/** How many imports the fake Godot has run. */
const imports = (f: ReturnType<typeof fakes>) =>
  existsSync(f.godotLog)
    ? readFileSync(f.godotLog, 'utf8')
        .split('\n')
        .filter((line) => line === 'import').length
    : 0

/** A scratch worktree of HEAD, added from `project`, and the call that adds it again. */
async function addedScratch(f: ReturnType<typeof fakes>, project: string) {
  const add = () => inProcess(project, 'worktree add', { ref: 'HEAD' }, f.env())
  const first = await add()
  expect(first.error).toBeNull()
  const sha = git(project, ['rev-parse', 'HEAD'])
  return { add, checkout: join(project, '.tmp/godot-dev/scratch', sha.slice(0, 10)) }
}

// Git answers for a folder that is no checkout of its own with the checkout around it: here the
// active one, at the same commit and clean, which a reuse check asked of the folder would pass.
const damage: Readonly<Record<string, (checkout: string) => void>> = {
  'was emptied': (checkout) => {
    rmSync(checkout, { recursive: true })
    mkdirSync(checkout)
  },
  'lost its .git': (checkout) => {
    rmSync(join(checkout, '.git'))
  },
  'names a worktree git no longer has': (checkout) => {
    writeFileSync(join(checkout, '.git'), 'gitdir: /nonexistent/worktrees/gone\n')
  },
}

it.skipIf(!isolation).each(Object.keys(damage))(
  'worktree add refuses a scratch folder that %s, and sets up nothing through it',
  async (how) => {
    const { f, root } = project()
    const { add, checkout } = await addedScratch(f, root)
    const before = imports(f)
    defined(damage[how], how)(checkout)
    const again = await add()
    expect(again.error?.code).toBe('WORKTREE_MISMATCH')
    expect(again.error?.message).toContain('godot-dev worktree remove')
    expect(imports(f)).toBe(before)
  },
)

it.skipIf(!isolation)(
  'an emptied scratch folder of a subfolder project never passes for the active project, and is made anew once pruned',
  async () => {
    const f = fakes()
    const repo = fixture(inSubfolder())
    cleanup.push(f.close, repo.close)
    const active = join(repo.ws.root, projectFolderName)
    mkdirSync(join(active, '.godot'))
    const { add, checkout } = await addedScratch(f, active)
    const before = imports(f)
    defined(damage['was emptied'], 'the damage')(checkout)
    expect((await add()).error?.code).toBe('WORKTREE_MISMATCH')
    expect(imports(f)).toBe(before)
    // The fix the refusal names: pruning the emptied worktree lets the next add make it again.
    expect((await inProcess(active, 'worktree remove', {}, f.env())).error).toBeNull()
    const anew = await add()
    expect(anew.data).toMatchObject({ reused: false })
    expect(existsSync(join((anew.data as { path: string }).path, 'project.godot'))).toBe(true)
  },
)
