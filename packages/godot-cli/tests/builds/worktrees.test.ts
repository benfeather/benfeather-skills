import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
// Scratch worktrees of older commits, and export, the operation that builds in one. Each runs in
// this process; the engine is the fake one, under the private namespace.
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { exportPresets, selectPresets } from '../../src/builds/builds.ts'
import { fakes } from '../support/fakes.ts'
import { defined, fixture, inNamespace, isolation } from '../support/fixtures.ts'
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
it.skipIf(!hasLfs)(
  'worktree add checks out without smudging LFS files one by one, then fills them in one pull',
  async () => {
    const { f, root } = project()
    // git-lfs's filters, as setup installs them, but with a smudge filter that notes whether it was
    // told to skip. Git reads no global or system config here: a filter.lfs.process there, as a
    // system-wide git-lfs install writes, would take precedence over the smudge filter.
    const env = f.env({ GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' })
    const log = join(f.dir, 'smudge.log')
    git(root, ['config', 'filter.lfs.clean', 'git-lfs clean -- %f'])
    git(root, ['config', 'filter.lfs.required', 'true'])
    git(root, [
      'config',
      'filter.lfs.smudge',
      `sh -c 'echo "skip=\${GIT_LFS_SKIP_SMUDGE:-}" >>${log}; exec git-lfs smudge -- "$1"' _ %f`,
    ])
    writeFileSync(join(root, '.gitattributes'), '*.png filter=lfs diff=lfs merge=lfs -text\n')
    writeFileSync(join(root, 'a.png'), 'png')
    const commit = (...args: readonly string[]) =>
      Bun.spawnSync(['git', ...args], { cwd: root, env })
    expect(commit('add', '.').exitCode).toBe(0)
    expect(commit('commit', '-qm', 'Add an LFS file').exitCode).toBe(0)
    // The clean filter stored a.png as an LFS pointer.
    expect(commit('show', 'HEAD:a.png').stdout.toString()).toContain('git-lfs')
    const result = await inProcess(root, 'worktree add', { ref: 'HEAD' }, env)
    expect(result.error).toBeNull()
    const path = z.looseObject({ path: z.string() }).parse(result.data).path
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual(['skip=1'])
    expect(readFileSync(join(path, 'a.png'), 'utf8')).toBe('png')
    expect(git(path, ['status', '--porcelain'])).toBe('')
    git(root, ['worktree', 'remove', '--force', path])
  },
)

inNamespace(
  'a clean scratch worktree is reused, a dirty one refused, and remove keeps its jobs',
  async () => {
    const { f, root } = project()
    const add = () => inProcess(root, 'worktree add', { ref: 'HEAD' }, f.env())
    const first = await add()
    expect(first.data).toMatchObject({ reused: false })
    const path = z.looseObject({ path: z.string() }).parse(first.data).path
    expect((await add()).data).toEqual({ ...z.looseObject({}).parse(first.data), reused: true })
    writeFileSync(join(path, 'notes.txt'), 'pending')
    expect((await add()).error?.code).toBe('WORKTREE_DIRTY')
    const remove = (at: string) => inProcess(root, 'worktree remove', { path: at }, f.env())
    expect((await remove(path)).error?.code).toBe('WORKTREE_DIRTY')
    expect((await remove(root)).error?.code).toBe('WORKTREE_NOT_OWNED')
    writeFileSync(join(path, 'notes.txt'), '')
    git(path, ['clean', '-qf'])
    // A folder under scratch/ that git never registered is not one to remove.
    const stray = join(path, '..', 'stray')
    mkdirSync(stray)
    expect((await remove(stray)).error?.message).toContain('not a registered scratch worktree')
    mkdirSync(join(path, '.tmp/logs'), { recursive: true })
    writeFileSync(join(path, '.tmp/logs/run.log'), 'ran')
    const removed = await remove(path)
    expect(removed.error).toBeNull()
    const data = z.looseObject({ removed: z.string(), evidence: z.string() }).parse(removed.data)
    expect(data.removed).toBe(path)
    expect(existsSync(join(data.evidence, 'manifest.json'))).toBe(true)
    expect(readFileSync(join(data.evidence, '.tmp/logs/run.log'), 'utf8')).toBe('ran')
    expect(existsSync(path)).toBe(false)
  },
)

inNamespace(
  'a scratch worktree moved to another commit is refused; outside git there is none',
  async () => {
    const { f, root } = project()
    writeFileSync(join(root, 'later.txt'), 'later')
    git(root, ['add', '.'])
    git(root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Later'])
    const add = () => inProcess(root, 'worktree add', { ref: 'HEAD~1' }, f.env())
    const path = z.looseObject({ path: z.string() }).parse((await add()).data).path
    git(path, ['checkout', '-q', '--detach', git(root, ['rev-parse', 'HEAD'])])
    expect((await add()).error?.code).toBe('WORKTREE_MISMATCH')
    const plain = join(root, '.tmp/plain')
    mkdirSync(plain, { recursive: true })
    writeFileSync(join(plain, 'project.godot'), 'config_version=5\n')
    const outside = await inProcess(plain, 'worktree add', { ref: 'HEAD' }, f.env())
    expect(outside.error?.code).toBe('GIT_REQUIRED')
  },
)

inNamespace("worktree add installs the project's packages as setup does", async () => {
  const { f, root } = project({
    'bun.lock': '{}',
    'tsconfig.json': '{}',
    'src/a.ts': '',
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
    }),
  })
  // A fake bun noting where it ran and with what.
  const log = join(f.dir, 'bun.log')
  const sh = defined(Bun.which('sh'), 'sh')
  writeFileSync(join(f.bin, 'bun'), `#!${sh}\necho "$PWD $*" >>${log}\n`)
  chmodSync(join(f.bin, 'bun'), 0o755)
  const env = f.env({ PATH: `${f.bin}:${defined(f.env()['PATH'], 'PATH')}` })
  const result = await inProcess(root, 'worktree add', { ref: 'HEAD' }, env)
  expect(result.error).toBeNull()
  const path = z.looseObject({ path: z.string() }).parse(result.data).path
  expect(readFileSync(log, 'utf8').trim()).toBe(
    `${path} install --frozen-lockfile --ignore-scripts`,
  )
  git(root, ['worktree', 'remove', '--force', path])
})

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

inNamespace(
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
    const data = z
      .looseObject({ revision: z.string(), outputs: z.array(z.string()) })
      .parse(result.data)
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

it('a preset with no name is skipped, and an export path names its file', () => {
  const presets = exportPresets(
    '[preset.0]\nplatform="Web"\n[preset.1]\nname="Mac"\nexport_path="out/My Game.zip"\n[preset.1.options]\nname="not the preset"\n',
  )
  expect(presets).toEqual([{ name: 'Mac', file: 'My Game.zip' }])
  expect(exportPresets('')).toEqual([])
})

inNamespace(
  'export builds a release with the templates given, by the configured engine, in a scratch worktree it keeps',
  async () => {
    const { f, root } = project({
      '.gitignore': '.tmp/\n.godot/\n',
      'export_presets.cfg': [
        '[preset.0]',
        'name="Linux"',
        'platform="Linux"',
        'export_filter="all_resources"',
        'include_filter=""',
        'exclude_filter=""',
        '[preset.0.options]',
        'x=1',
        '',
      ].join('\n'),
    })
    // An export writes the templates' version and its arguments to its output file.
    const engine = join(f.bin, 'exporting-godot')
    writeFileSync(
      engine,
      `#!/bin/sh\nfor a; do last=$a; done\ncase " $* " in *" --export-"*) echo "$(cat "$XDG_DATA_HOME/godot/export_templates/version.txt") $*" >"$last"; exit 0 ;; esac\nexec ${f.godot} "$@"\n`,
    )
    chmodSync(engine, 0o755)
    const templates = join(root, '.tmp/templates')
    mkdirSync(templates, { recursive: true })
    writeFileSync(join(templates, 'version.txt'), '4.7.stable')
    writeFileSync(
      join(root, 'godot-cli.json'),
      JSON.stringify({ version: 1, devShell: 'none', engine: { executable: engine } }),
    )
    const env = { ...f.env(), GODOT: undefined, GODOT_EXPORT_TEMPLATES: templates }
    const scratch = await inProcess(root, 'worktree add', { ref: 'HEAD' }, env)
    const result = await inProcess(root, 'export', { release: true }, env)
    expect(result.error).toBeNull()
    const built = readFileSync(join(root, 'build/linux/game.x86_64'), 'utf8')
    expect(built).toMatch(/^4\.7\.stable .*--export-release Linux /u)
    expect(git(root, ['worktree', 'list', '--porcelain'])).toContain(
      z.looseObject({ path: z.string() }).parse(scratch.data).path,
    )
  },
)

it('export names and outputs come from the Godot preset file', () => {
  expect(
    exportPresets(
      '[preset.0]\nname="Windows Desktop"\nplatform="Windows Desktop"\nexport_path="../build/my_game.exe"\n[preset.0.options]\nname="not a preset"\n[preset.1]\nname="Browser"\nplatform="Web"\n',
    ),
  ).toEqual([
    { name: 'Windows Desktop', file: 'my_game.exe' },
    { name: 'Browser', file: 'game.html' },
  ])
})
