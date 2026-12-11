import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { cleanEnv, git, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterAll, expect, it } from 'vitest'
import { z } from 'zod'

import { cliPath, fixture, useFixtures } from '../support/fixtures.ts'

const mergeFixtures = useFixtures()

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
    env: { ...ownEnv(), CLAUDE_CODE_REMOTE: undefined, ...env },
    stdout: 'pipe',
  })
  return z
    .looseObject({ ok: z.boolean(), data: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(proc.stdout.toString()))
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
  expect(readFileSync(hook, 'utf8')).toContain('# Installed by godot-cli hooks install.')
  expect(statSync(hook).mode & 0o111).not.toBe(0)
})

// A checkout's root, where git runs a hook, holding our hook as both hooks.
function hookCheckout(text: string) {
  const dir = mkdtempSync(join(tmpdir(), 'hook-'))
  const fake = (bin: string, label: string) => {
    mkdirSync(join(dir, bin), { recursive: true })
    const path = join(dir, bin, 'godot-cli')
    writeFileSync(path, `#!/bin/sh\necho "${label} merge=$GODOT_CLI_CONCLUDING_MERGE $*"\n`)
    chmodSync(path, 0o755)
  }
  writeFileSync(join(dir, 'pre-commit'), text)
  writeFileSync(join(dir, 'pre-merge-commit'), text)
  const ran = (name: string, path: string) =>
    Bun.spawnSync(['/bin/sh', name], {
      cwd: dir,
      env: { PATH: path },
      stdout: 'pipe',
      stderr: 'pipe',
    })
  return {
    dir,
    local: () => {
      fake('node_modules/.bin', 'local')
    },
    onPath: () => {
      fake('bin', 'path')
    },
    ran,
    out: (name: string, path: string) => ran(name, path).stdout.toString().trim(),
    close: () => {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

function ourHook() {
  const { root, hook } = hooksRepo()
  install(root)
  return readFileSync(hook, 'utf8')
}

it("our hook runs the checkout's own godot-cli with no PATH, before one on PATH", () => {
  const checkout = hookCheckout(ourHook())
  checkout.local()
  checkout.onPath()
  expect(checkout.out('pre-commit', '')).toBe('local merge= verify --quiet --staged')
  expect(checkout.out('pre-merge-commit', '')).toBe('local merge=1 verify --quiet --staged')
  expect(checkout.out('pre-commit', join(checkout.dir, 'bin'))).toMatch(/^local /u)
  checkout.close()
})

it('without a local install our hook runs the godot-cli on PATH, and fails the commit without one', () => {
  const checkout = hookCheckout(ourHook())
  checkout.onPath()
  expect(checkout.out('pre-commit', join(checkout.dir, 'bin'))).toBe(
    'path merge= verify --quiet --staged',
  )
  const missing = checkout.ran('pre-commit', '/nonexistent')
  expect(missing.exitCode).toBe(1)
  expect(missing.stderr.toString()).toContain('node_modules/.bin/godot-cli')
  checkout.close()
})

it("replaces godot-dev's hook, its predecessor", () => {
  const { root, hook, mergeHook } = hooksRepo()
  writeFileSync(hook, '#!/bin/sh\n# Installed by godot-dev hooks install.\nexec godot-dev verify\n')
  expect(install(root).data).toMatchObject({
    preCommit: { installed: true },
    preMergeCommit: { installed: true },
  })
  expect(readFileSync(hook, 'utf8')).toBe(readFileSync(mergeHook, 'utf8'))
  expect(readFileSync(hook, 'utf8')).not.toContain('godot-dev')
})

it('upgrades a checkout with only an older pre-commit hook and can be run again', () => {
  const { root, hook, mergeHook } = hooksRepo()
  writeFileSync(hook, '#!/bin/sh\n# Installed by godot-cli hooks install.\nexec old/dev verify\n')
  const result = install(root)
  expect(result.data).toMatchObject({
    preCommit: { installed: true },
    preMergeCommit: { installed: true },
  })
  const script = readFileSync(hook, 'utf8')
  expect(script).not.toContain('old/dev')
  expect(readFileSync(mergeHook, 'utf8')).toBe(script)
  expect(statSync(mergeHook).mode & 0o111).not.toBe(0)

  expect(install(root)).toEqual(result)
  expect(readFileSync(hook, 'utf8')).toBe(script)
  expect(readFileSync(mergeHook, 'utf8')).toBe(script)
})

it("another installer's hook that runs the gate is kept, without a warning", () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, 'exec godot-cli verify --quiet')
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({ preCommit: { installed: false, kept: hook } })
  expect(result.data).toHaveProperty('preCommit.reason', expect.stringContaining('gate too'))
  expect(result.data).not.toHaveProperty('preCommit.warning')
  expect(readFileSync(hook, 'utf8')).toBe(text)
})

it('a hook naming the gate only in a comment is kept with a warning', () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, '# Unlike godot-cli verify, this lints only.\nexec lint')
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

function mergeIncoming(doc: string) {
  const f = mergeFixtures({
    'godot-cli.json': JSON.stringify({ version: 1, devShell: 'none' }),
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
  const executable = join(bin, 'godot-cli')
  writeFileSync(executable, '#!/bin/sh\nexec bun "$GODOT_CLI_TEST_CLI" "$@"\n', { mode: 0o755 })
  const merge = Bun.spawnSync(['git', 'merge', '--no-edit', 'incoming'], {
    cwd: root,
    env: {
      ...cleanEnv(),
      GODOT_CLI_TEST_CLI: cliPath,
      PATH: [bin, ownEnv()['PATH']].join(':'),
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
  const { root, before, incoming, exitCode, output } = mergeIncoming('# Incoming\n')
  expect(output).toContain('PASS')
  expect(exitCode).toBe(0)
  expect(git(root, ['rev-parse', 'HEAD^1', 'HEAD^2'])).toBe(`${before}\n${incoming}`)
})

it('blocks a clean merge when the staged gate fails', () => {
  const { root, before, exitCode, output } = mergeIncoming('# Incoming\n\n[gone](missing.md)\n')
  expect(output).toContain('LINKS_FAILED')
  expect(output).toContain('missing.md')
  expect(exitCode).not.toBe(0)
  expect(git(root, ['rev-parse', 'HEAD'])).toBe(before)
})
