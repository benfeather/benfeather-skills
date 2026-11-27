import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git } from 'dev-runtime'
// Scratch worktrees of older commits, and the operations that build in one: compare-builds and
// export. Each runs in this process; the engine is the fake one, under the private namespace.
import { afterEach, expect, it } from 'vitest'

import { exportPresets, selectPresets } from '../../src/builds/builds.ts'
import { fakes } from '../support/fakes.ts'
import { fixture, inSubfolder, isolation, defined, projectFolderName } from '../support/fixtures.ts'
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
 * Commits an LFS-tracked `a.png` under `folder` of the repository at `root`, its lfs rule in that
 * folder's .gitattributes, with git-lfs's filters as setup installs them but a smudge filter noting
 * whether it was told to skip. Git reads no global or system config here: a filter.lfs.process
 * there, as a system-wide git-lfs install writes, would take precedence over the smudge filter.
 */
function commitLfsFile(f: ReturnType<typeof fakes>, root: string, folder = '') {
  const env = f.env({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' })
  const log = join(f.dir, 'smudge.log')
  git(root, ['config', 'filter.lfs.clean', 'git-lfs clean -- %f'])
  git(root, ['config', 'filter.lfs.required', 'true'])
  git(root, [
    'config',
    'filter.lfs.smudge',
    `sh -c 'echo "skip=\${GIT_LFS_SKIP_SMUDGE:-}" >>${log}; exec git-lfs smudge -- "$1"' _ %f`,
  ])
  writeFileSync(join(root, folder, '.gitattributes'), '*.png filter=lfs diff=lfs merge=lfs -text\n')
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

it.skipIf(!isolation)(
  'a clean scratch worktree is reused, a dirty one refused, and remove keeps its jobs',
  async () => {
    const { f, root } = project()
    const add = () => inProcess(root, 'worktree add', { ref: 'HEAD' }, f.env())
    const first = await add()
    expect(first.data).toMatchObject({ reused: false })
    const path = (first.data as { path: string }).path
    expect((await add()).data).toEqual({ ...(first.data as object), reused: true })
    writeFileSync(join(path, 'notes.txt'), 'pending')
    expect((await add()).error?.code).toBe('WORKTREE_DIRTY')
    const remove = (at: string) => inProcess(root, 'worktree remove', { path: at }, f.env())
    expect((await remove(path)).error?.code).toBe('WORKTREE_DIRTY')
    expect((await remove(root)).error?.code).toBe('WORKTREE_NOT_OWNED')
    writeFileSync(join(path, 'notes.txt'), '')
    git(path, ['clean', '-qf'])
    const removed = await remove(path)
    expect(removed.error).toBeNull()
    const data = removed.data as { removed: string; evidence: string }
    expect(data.removed).toBe(path)
    expect(existsSync(join(data.evidence, 'manifest.json'))).toBe(true)
    expect(existsSync(path)).toBe(false)
  },
)

it.skipIf(!isolation)(
  'a subfolder project gets a scratch worktree of its repository, holding the project at its folder',
  async () => {
    const f = fakes()
    const repo = fixture(inSubfolder())
    cleanup.push(f.close, repo.close)
    const project = join(repo.ws.root, projectFolderName)
    mkdirSync(join(project, '.godot'))
    const added = await inProcess(project, 'worktree add', { ref: 'HEAD' }, f.env())
    expect(added.error).toBeNull()
    const path = (added.data as { path: string }).path
    expect(git(path, ['rev-parse', '--show-prefix'])).toBe(`${projectFolderName}/`)
    expect(existsSync(join(path, 'project.godot'))).toBe(true)
    const removed = await inProcess(project, 'worktree remove', { path }, f.env())
    expect(removed.error).toBeNull()
    expect(existsSync(dirname(path))).toBe(false)
  },
)

it.skipIf(!isolation)(
  "worktree add installs the project's packages as setup does, which doctor reports missing",
  async () => {
    const { f, root } = project({
      'bun.lock': '{}',
      'tsconfig.json': '{}',
      'src/a.ts': '',
      'godot-dev.json': JSON.stringify({
        version: 1,
        devShell: 'none',
        typescript: { project: 'tsconfig.json', sources: ['src'] },
      }),
    })
    // A fake bun noting where it ran and with what.
    const log = join(f.dir, 'bun.log')
    const sh = defined(Bun.which('sh'), 'sh')
    writeFileSync(join(f.bin, 'bun'), `#!${sh}\necho "$PWD $*" >>${log}\n`)
    chmodSync(join(f.bin, 'bun'), 0o755)
    const env = f.env({ PATH: `${f.bin}:${defined(f.env()['PATH'], 'PATH')}` })
    const doctor = await inProcess(root, 'doctor', {}, env)
    const packages = (doctor.data as { capabilities: { projectPackages: unknown } }).capabilities
      .projectPackages as { available: boolean; missing: string[]; next: string }
    expect(packages.available).toBe(false)
    expect(packages.missing).toContain('oxlint')
    expect(packages.next).toContain('godot-dev setup')
    const result = await inProcess(root, 'worktree add', { ref: 'HEAD' }, env)
    expect(result.error).toBeNull()
    const path = (result.data as { path: string }).path
    expect(readFileSync(log, 'utf8').trim()).toBe(
      `${path} install --frozen-lockfile --ignore-scripts`,
    )
    git(root, ['worktree', 'remove', '--force', path])
  },
)

it('worktree remove prunes registered worktrees whose folder is empty; doctor lists them', async () => {
  const { f, root } = project()
  const path = join(root, '.claude/worktrees/emptied')
  git(root, ['worktree', 'add', '--quiet', '--lock', '-b', 'emptied', path])
  // A host's cleanup empties the folder but leaves the worktree registered and locked.
  rmSync(path, { recursive: true })
  mkdirSync(path)
  expect(() => git(root, ['worktree', 'remove', '--force', '--force', path])).toThrow(/\.git/u)
  const doctor = await inProcess(root, 'doctor', {}, f.env())
  expect(doctor.data).toMatchObject({ emptyWorktrees: [path] })
  const removed = await inProcess(root, 'worktree remove', {}, f.env())
  expect(removed.data).toEqual({ pruned: [path] })
  expect(git(root, ['worktree', 'list', '--porcelain'])).not.toContain(path)
  expect(existsSync(path)).toBe(false)
  // Its branch may hold work, so it stays.
  expect(git(root, ['branch', '--list', 'emptied'])).toContain('emptied')
})

it.skipIf(!isolation)(
  'compare-builds puts back the files it copied and removes its tree, even when it fails',
  async () => {
    const { f, root } = project({ 'game/a.gd': 'extends Node\n' })
    writeFileSync(join(root, 'game/a.gd'), 'extends Node2D\n')
    mkdirSync(join(root, 'notes'))
    writeFileSync(join(root, 'notes/new.txt'), 'new')
    // Each build names its shot after its own folder, so no names match.
    const shot = ['sh', '-c', 'touch "$0/$(basename "$PWD").png"', '@OUT@']
    const compare = (input: Readonly<Record<string, unknown>>) =>
      inProcess(root, 'image compare-builds', { ref: 'HEAD', forward: shot, ...input }, f.env())
    const result = await compare({ out: '.tmp/compare', copy: ['game/a.gd', 'notes/new.txt'] })
    expect(result.error?.code).toBe('NO_MATCHING_IMAGES')
    expect(existsSync(join(root, '.tmp/compare/current'))).toBe(true)
    expect(existsSync(join(root, '.tmp/godot-dev/scratch'))).toBe(true)
    expect(git(root, ['worktree', 'list', '--porcelain'])).not.toContain('scratch')
    // An output folder holding files is kept outside .tmp/; under it, a comparison writes again.
    expect((await compare({ out: 'notes' })).error?.code).toBe('OUTPUT_EXISTS')
    expect((await compare({ out: '.tmp/compare' })).error?.code).toBe('NO_MATCHING_IMAGES')
    expect((await compare({ out: '.tmp/again', copy: ['notes'] })).error?.code).toBe(
      'INVALID_ARGUMENT',
    )
  },
)

it.skipIf(!isolation)(
  "compare-builds hands its checkout lease to the capture, so a godot-dev child doesn't wait on it",
  async () => {
    const { f, root } = project()
    // A capture that claims its checkout's lease without waiting, as scenario run does, then shoots.
    const locks = join(import.meta.dirname, '../../src/core/locks.ts')
    const claim = `const { lease } = await import(${JSON.stringify(locks)}); (await lease('.tmp/godot-dev/locks/workspace', 'scenario run'))(); await Bun.write(process.argv[1] + '/shot.png', '')`
    await inProcess(
      root,
      'image compare-builds',
      { ref: 'HEAD', out: '.tmp/compare', forward: ['bun', '-e', claim, '@OUT@'] },
      f.env(),
    )
    // Both captures shot; the sheet of them is image sheet's to test.
    const before = git(root, ['rev-parse', '--short=10', 'HEAD'])
    for (const build of ['current', before])
      expect(existsSync(join(root, '.tmp/compare', build, 'shot.png'))).toBe(true)
  },
)

it.skipIf(!isolation)(
  'compare-builds --mode gpu takes the GPU before its checkout and hands it down, so a GPU capture draws',
  async () => {
    const { f, root } = project()
    // A capture drawing on the GPU, as engine run --render gpu does: without a GPU lease handed
    // down, the current build's capture, given this checkout's lease, fails GPU_NOT_INHERITED.
    const turns = join(import.meta.dirname, '../../src/core/engine-admission.ts')
    const context = join(import.meta.dirname, '../../src/core/context.ts')
    const draw = `const { withTurn } = await import(${JSON.stringify(turns)}); const { workspace } = await import(${JSON.stringify(context)}); const ctx = { ws: workspace(process.cwd()), env: process.env, signal: AbortSignal.timeout(5000) }; await withTurn(ctx, { operation: 'capture', render: 'gpu' }, () => Bun.write(process.argv[1] + '/shot.png', ''))`
    const compare = (input: Readonly<Record<string, unknown>>) =>
      inProcess(
        root,
        'image compare-builds',
        { ref: 'HEAD', forward: ['bun', '-e', draw, '@OUT@'], ...input },
        f.env(),
      )
    expect(JSON.stringify((await compare({ out: '.tmp/software' })).error)).toContain(
      'GPU_NOT_INHERITED',
    )
    await compare({ out: '.tmp/gpu', mode: 'gpu' })
    // Both captures drew; the sheet of them is image sheet's to test.
    const before = git(root, ['rev-parse', '--short=10', 'HEAD'])
    for (const build of ['current', before])
      expect(existsSync(join(root, '.tmp/gpu', build, 'shot.png'))).toBe(true)
  },
)

it.skipIf(!isolation)(
  'export builds each preset of the committed HEAD into build/ from a scratch worktree',
  async () => {
    const { f, root } = project({
      'export_presets.cfg':
        '[preset.0]\n\nname="Linux"\nplatform="Linux"\nexport_path=""\n\n[preset.0.options]\n\nx=1\n',
    })
    // The fake engine, with an export that writes its output file.
    const engine = join(f.bin, 'exporting-godot')
    writeFileSync(
      engine,
      `#!/bin/sh\nfor a; do last=$a; done\ncase " $* " in *" --export-"*) printf build >"$last"; exit 0 ;; esac\nexec ${f.godot} "$@"\n`,
    )
    chmodSync(engine, 0o755)
    const result = await inProcess(root, 'export', {}, f.env({ GODOT: engine }))
    expect(result.error).toBeNull()
    const data = result.data as { revision: string; outputs: string[] }
    expect(data.revision).toBe(git(root, ['rev-parse', 'HEAD']))
    expect(data.outputs).toEqual([join(root, 'build/linux/game.x86_64')])
    expect(readFileSync(defined(data.outputs[0]), 'utf8')).toBe('build')
    expect(git(root, ['worktree', 'list', '--porcelain'])).not.toContain('scratch')
  },
)

it('the export presets named are chosen in order, and a missing one is named', () => {
  const presets = exportPresets(
    '[preset.0]\nname="Web"\nplatform="Web"\n[preset.1]\nname="Win"\nplatform="Windows Desktop"\n',
  )
  expect(presets).toEqual([
    { name: 'Web', file: 'game.html' },
    { name: 'Win', file: 'game.exe' },
  ])
  expect(selectPresets(presets, [])).toEqual(presets)
  expect(selectPresets(presets, ['Win', 'Web']).map((p) => p.name)).toEqual(['Win', 'Web'])
  expect(() => selectPresets(presets, ['Mac'])).toThrow('Mac')
  expect(() => selectPresets([], [])).toThrow('No export presets are configured.')
})
