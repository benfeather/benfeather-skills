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

import { afterAll, expect, test } from 'vitest'

import { cliPath, fixture } from './fixtures.ts'

let installer: { root: string; hook: string; close: () => void } | undefined
function hooksRepo() {
  if (!installer) {
    const f = fixture()
    installer = { root: f.ws.root, hook: join(f.ws.root, '.git/hooks/pre-commit'), close: f.close }
  }
  rmSync(installer.hook, { force: true })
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

test('with no hook, install writes ours, executable and marked', () => {
  const { root, hook } = hooksRepo()
  expect(install(root)).toMatchObject({ ok: true, data: { installed: true } })
  expect(readFileSync(hook, 'utf8')).toContain('# Installed by godot-dev hooks install.')
  expect(statSync(hook).mode & 0o111).toBeTruthy()
})

test('our hook runs the staged gate of the godot-dev on PATH, and fails the commit without one', () => {
  const { root, hook } = hooksRepo()
  install(root)
  const text = readFileSync(hook, 'utf8')
  const dir = mkdtempSync(join(tmpdir(), 'hook-'))
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin/godot-dev'), '#!/bin/sh\necho "$*"\n')
  chmodSync(join(dir, 'bin/godot-dev'), 0o755)
  writeFileSync(join(dir, 'hook'), text)
  const ran = Bun.spawnSync(['/bin/sh', 'hook'], {
    cwd: dir,
    env: { PATH: `${join(dir, 'bin')}:/usr/bin:/bin` },
    stdout: 'pipe',
  })
  expect(ran.stdout.toString().trim()).toBe('verify --quiet --staged')
  const missing = Bun.spawnSync(['/bin/sh', 'hook'], {
    cwd: dir,
    env: { PATH: '/nonexistent' },
    stderr: 'pipe',
  })
  expect(missing.exitCode).toBe(1)
  expect(missing.stderr.toString()).toContain('godot-dev is not on PATH')
  rmSync(dir, { recursive: true, force: true })
})

test('our older hook, as one that ran a checkout-local tools/dev, is replaced', () => {
  const { root, hook } = hooksRepo()
  writeFileSync(hook, '#!/bin/sh\n# Installed by godot-dev hooks install.\nexec old/dev verify\n')
  expect(install(root).data).toMatchObject({ installed: true })
  expect(readFileSync(hook, 'utf8')).not.toContain('old/dev')
})

test("another installer's hook that runs the gate is kept, without a warning", () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, 'exec godot-dev verify --quiet')
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({ installed: false, kept: hook })
  expect(String(result.data['reason'])).toContain('runs the gate too')
  expect(result.data['warning']).toBeUndefined()
  expect(readFileSync(hook, 'utf8')).toBe(text)
})

test('a hook naming the gate only in a comment is kept with a warning', () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, '# Unlike godot-dev verify, this lints only.\nexec lint')
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(String(result.data['warning'])).toContain('skip the gate')
  expect(readFileSync(hook, 'utf8')).toBe(text)
})

test('an unrelated hook is kept with a warning, and install still succeeds', () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, 'exec other-tool')
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({ installed: false, kept: hook })
  expect(String(result.data['warning'])).toContain('Merge the two by hand')
  expect(readFileSync(hook, 'utf8')).toBe(text)
})

test('a cloud session installs nothing', () => {
  const { root, hook } = hooksRepo()
  expect(install(root, { CLAUDE_CODE_REMOTE: 'true' }).data).toMatchObject({ installed: false })
  expect(existsSync(hook)).toBe(false)
})
