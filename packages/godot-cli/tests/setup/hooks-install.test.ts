import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { cleanEnv, git } from 'dev-runtime'
import { afterAll, expect, it } from 'vitest'

import {
  cliPath,
  fixture,
  inSubfolder,
  projectFolderName,
  useFixtures,
} from '../support/fixtures.ts'

const mergeFixtures = useFixtures()
const searchPath = process.env['PATH'] ?? ''

let installer: { root: string; hook: string; mergeHook: string; close: () => void } | undefined
function hooksRepo() {
  if (!installer) {
    const f = fixture()
    installer = {
      root: f.ws.root,
      hook: join(f.ws.commonDir, 'hooks/pre-commit'),
      mergeHook: join(f.ws.commonDir, 'hooks/pre-merge-commit'),
      close: f.close,
    }
  }
  rmSync(installer.hook, { force: true })
  rmSync(installer.mergeHook, { force: true })
  return installer
}
afterAll(() => installer?.close())

function install(root: string, env: Readonly<Record<string, string | undefined>> = {}) {
  const proc = Bun.spawnSync(['bun', cliPath, '--json', 'hooks', 'install'], {
    cwd: root,
    env: { ...process.env, CLAUDE_CODE_REMOTE: undefined, ...env },
    stdout: 'pipe',
  })
  return JSON.parse(proc.stdout.toString()) as { ok: boolean; data: Record<string, unknown> }
}

function foreign(hook: string, body: string): string {
  const text = `#!/bin/sh\n# Installed by something else.\n${body}\n`
  writeFileSync(hook, text)
  chmodSync(hook, 0o755)
  return text
}

it('with no hook, install writes ours, executable and marked', () => {
  const { root, hook } = hooksRepo()
  expect(install(root)).toMatchObject({ ok: true, data: { preCommit: { installed: true } } })
  expect(readFileSync(hook, 'utf8')).toContain('# Installed by godot-dev hooks install.')
  expect(statSync(hook).mode & 0o111).toBeTruthy()
})

it('our hook runs the staged gate of the godot-dev on PATH, and fails the commit without one', () => {
  const { root, hook } = hooksRepo()
  install(root)
  const text = readFileSync(hook, 'utf8')
  const dir = mkdtempSync(join(tmpdir(), 'hook-'))
  mkdirSync(join(dir, 'bin'))
  writeFileSync(
    join(dir, 'bin/godot-dev'),
    '#!/bin/sh\necho "merge=$GODOT_DEV_CONCLUDING_MERGE $*"\n',
  )
  chmodSync(join(dir, 'bin/godot-dev'), 0o755)
  writeFileSync(join(dir, 'hook'), text)
  writeFileSync(join(dir, 'pre-merge-commit'), text)
  const ran = (name: string) =>
    Bun.spawnSync(['/bin/sh', name], {
      cwd: dir,
      env: { PATH: `${join(dir, 'bin')}:/usr/bin:/bin` },
      stdout: 'pipe',
    })
      .stdout.toString()
      .trim()
  expect(ran('hook')).toBe('merge= verify --quiet --staged')
  expect(ran('pre-merge-commit')).toBe('merge=1 verify --quiet --staged')
  const missing = Bun.spawnSync(['/bin/sh', 'hook'], {
    cwd: dir,
    env: { PATH: '/nonexistent' },
    stderr: 'pipe',
  })
  expect(missing.exitCode).toBe(1)
  expect(missing.stderr.toString()).toContain('godot-dev is not on PATH')
  rmSync(dir, { recursive: true, force: true })
})

it("a subfolder project's hooks run the gate in its folder, as git runs them from the checkout's root", () => {
  const f = mergeFixtures(inSubfolder())
  const project = join(f.ws.root, projectFolderName)
  expect(install(project)).toMatchObject({ ok: true, data: { preCommit: { installed: true } } })
  const bin = join(f.ws.root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'godot-dev'), '#!/bin/sh\npwd -P\n')
  chmodSync(join(bin, 'godot-dev'), 0o755)
  const ran = Bun.spawnSync(['/bin/sh', join(f.ws.commonDir, 'hooks/pre-commit')], {
    cwd: f.ws.root,
    env: { PATH: `${bin}:/usr/bin:/bin` },
    stdout: 'pipe',
  })
  expect(ran.stdout.toString().trim()).toBe(realpathSync(project))
})

it("a subfolder project's installed hook passes a commit outside the project that it would refuse of one inside", () => {
  // A disk floor no machine meets: the first thing a judged gate checks, before anything runs.
  const f = mergeFixtures(
    inSubfolder({
      'godot-dev.json': JSON.stringify({ version: 1, devShell: 'none', disk: { floorGB: 1e9 } }),
    }),
  )
  expect(install(join(f.ws.root, projectFolderName))).toMatchObject({ ok: true })
  const bin = join(f.ws.root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'godot-dev'), `#!/bin/sh\nexec '${process.execPath}' '${cliPath}' "$@"\n`)
  chmodSync(join(bin, 'godot-dev'), 0o755)
  const commit = (...args: readonly string[]) =>
    Bun.spawnSync(['git', 'commit', '-q', ...args], {
      cwd: f.ws.root,
      env: { ...cleanEnv(), PATH: `${bin}:${searchPath}` },
      stdout: 'pipe',
      stderr: 'pipe',
    })
  // Staged only in the index git hands the hook, as commit -a stages a tracked file.
  f.write('README.md', 'changed\n')
  expect(commit('-am', 'Change the README').exitCode).toBe(0)
  expect(git(f.ws.root, ['log', '-1', '--format=%s'])).toBe('Change the README')
  f.write(`${projectFolderName}/main.gd`, 'extends Node\n')
  git(f.ws.root, ['add', '.'])
  const inside = commit('-m', 'Change the project')
  expect(inside.exitCode).toBe(1)
  // Git sends a hook's output to its own stderr.
  expect(inside.stderr.toString()).toContain('LOW_DISK')
})

it('upgrades a checkout with only an older pre-commit hook and can be run again', () => {
  const { root, hook, mergeHook } = hooksRepo()
  writeFileSync(hook, '#!/bin/sh\n# Installed by godot-dev hooks install.\nexec old/dev verify\n')
  const result = install(root)
  expect(result.data).toMatchObject({
    preCommit: { installed: true },
    preMergeCommit: { installed: true },
  })
  const script = readFileSync(hook, 'utf8')
  expect(script).not.toContain('old/dev')
  expect(readFileSync(mergeHook, 'utf8')).toBe(script)
  expect(statSync(mergeHook).mode & 0o111).toBeTruthy()

  expect(install(root)).toEqual(result)
  expect(readFileSync(hook, 'utf8')).toBe(script)
  expect(readFileSync(mergeHook, 'utf8')).toBe(script)
})

it("another installer's hook that runs the gate is kept, without a warning", () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, 'exec godot-dev verify --quiet')
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({ preCommit: { installed: false, kept: hook } })
  expect(result.data).toHaveProperty('preCommit.reason', expect.stringContaining('gate too'))
  expect(result.data).not.toHaveProperty('preCommit.warning')
  expect(readFileSync(hook, 'utf8')).toBe(text)
})

it('a hook naming the gate only in a comment is kept with a warning', () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, '# Unlike godot-dev verify, this lints only.\nexec lint')
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(result.data).toHaveProperty('preCommit.warning', expect.stringContaining('skip the gate'))
  expect(readFileSync(hook, 'utf8')).toBe(text)
})

it('an unrelated hook is kept with a warning, and install still succeeds', () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, 'exec other-tool')
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({ preCommit: { installed: false, kept: hook } })
  expect(result.data).toHaveProperty('preCommit.warning', expect.stringContaining('by hand'))
  expect(readFileSync(hook, 'utf8')).toBe(text)
})

it('keeps a foreign merge hook while installing the commit hook', () => {
  const { root, hook, mergeHook } = hooksRepo()
  const script = foreign(mergeHook, 'exec other-tool')
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({
    preCommit: { installed: true, path: hook },
    preMergeCommit: { installed: false, kept: mergeHook },
  })
  expect(result.data).toHaveProperty('preMergeCommit.warning')
  expect(readFileSync(mergeHook, 'utf8')).toBe(script)
})

it('a cloud session installs nothing', () => {
  const { root, hook, mergeHook } = hooksRepo()
  expect(install(root, { CLAUDE_CODE_REMOTE: 'true' }).data).toMatchObject({ installed: false })
  expect(existsSync(hook)).toBe(false)
  expect(existsSync(mergeHook)).toBe(false)
})

function mergeIncoming(doc: string, total?: number) {
  const f = mergeFixtures({
    'godot-dev.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      policies: { docBudgets: { files: { 'incoming.md': 10, 'current.md': 10 }, total } },
    }),
  })
  const root = f.ws.root
  const base = git(root, ['branch', '--show-current'])
  git(root, ['config', 'core.hooksPath', '.git/hooks'])
  git(root, ['switch', '-qc', 'incoming'])
  f.write('incoming.md', doc)
  git(root, ['add', 'incoming.md'])
  git(root, ['commit', '-qm', 'Incoming doc'])
  const incoming = git(root, ['rev-parse', 'HEAD'])
  git(root, ['switch', '-q', base])
  f.write('current.md', '# Current branch\n')
  git(root, ['add', 'current.md'])
  git(root, ['commit', '-qm', 'Current branch doc'])
  const before = git(root, ['rev-parse', 'HEAD'])

  expect(install(root).ok).toBe(true)
  const bin = join(root, '.git/bin')
  mkdirSync(bin)
  const executable = join(bin, 'godot-dev')
  writeFileSync(executable, '#!/bin/sh\nexec bun "$GODOT_DEV_TEST_CLI" "$@"\n', { mode: 0o755 })
  const merge = Bun.spawnSync(['git', 'merge', '--no-edit', 'incoming'], {
    cwd: root,
    env: {
      ...cleanEnv(),
      GODOT_DEV_TEST_CLI: cliPath,
      PATH: [bin, process.env['PATH']].join(':'),
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return {
    root,
    before,
    incoming,
    exitCode: merge.exitCode,
    output: merge.stdout.toString() + merge.stderr.toString(),
  }
}

it('commits a clean merge when the staged gate passes', () => {
  const { root, before, incoming, exitCode, output } = mergeIncoming(
    `xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n`,
  )
  expect(output).toContain('PASS')
  expect(exitCode).toBe(0)
  expect(git(root, ['rev-parse', 'HEAD^1', 'HEAD^2'])).toBe(`${before}\n${incoming}`)
})

it('blocks a clean merge when the staged gate fails', () => {
  const { root, before, exitCode, output } = mergeIncoming(
    `xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n`,
  )
  expect(output).toContain('DOCS_OVER_BUDGET')
  expect(output).toContain('incoming.md:')
  expect(exitCode).not.toBe(0)
  expect(git(root, ['rev-parse', 'HEAD'])).toBe(before)
})

it('blocks a clean merge whose sides each fit the total but together break it, naming the docs', () => {
  // Each side's docs fit the total of 14 tokens (10 incoming, 5 current); the merged 15 are over it.
  const { root, before, exitCode, output } = mergeIncoming(`${'x'.repeat(39)}\n`, 14)
  expect(output).toMatch(/total: 15 tokens, 1 over its budget of 14, from incoming\.md \d+, /u)
  expect(output).toContain('Failed: docs.')
  expect(exitCode).not.toBe(0)
  expect(git(root, ['rev-parse', 'HEAD'])).toBe(before)
})
