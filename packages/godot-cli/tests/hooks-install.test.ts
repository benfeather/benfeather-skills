import {
  chmodSync,
  cpSync,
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

import { checkout, fixture } from './fixtures.ts'

// hooks install (master's install_hooks_test.sh).

// The hook's launcher must sit inside the checkout, so these run a copy of the toolkit in one.
let installer: { root: string; hook: string; close: () => void } | undefined
function hooksRepo() {
  if (!installer) {
    const f = fixture()
    cpSync(join(checkout, 'tools'), join(f.ws.root, 'tools'), { recursive: true })
    installer = { root: f.ws.root, hook: join(f.ws.root, '.git/hooks/pre-commit'), close: f.close }
  }
  rmSync(installer.hook, { force: true })
  return installer
}
afterAll(() => installer?.close())

function install(root: string, env: Readonly<Record<string, string | undefined>> = {}) {
  const proc = Bun.spawnSync(['bun', join(root, 'tools/cli.ts'), '--json', 'hooks', 'install'], {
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

test('our hook runs verify without --staged on a branch whose toolkit predates it', () => {
  const { root, hook } = hooksRepo()
  install(root)
  const text = readFileSync(hook, 'utf8')
  for (const staged of [false, true]) {
    const dir = mkdtempSync(join(tmpdir(), 'hook-'))
    mkdirSync(join(dir, 'tools'))
    const help = staged ? '--staged' : '--quiet'
    const dev = `#!/bin/sh\n[ "$2" = --help ] && { echo ${help}; exit 0; }\necho "$*"\n`
    writeFileSync(join(dir, 'tools/dev'), dev)
    chmodSync(join(dir, 'tools/dev'), 0o755)
    // The hook launches 'tools/dev' from the checkout it runs in.
    writeFileSync(join(dir, 'hook'), text)
    const proc = Bun.spawnSync(['sh', 'hook'], { cwd: dir, stdout: 'pipe' })
    expect(proc.stdout.toString().trim()).toBe(
      staged ? 'verify --quiet --staged' : 'verify --quiet',
    )
    rmSync(dir, { recursive: true, force: true })
  }
})

test('our older hooks are replaced', () => {
  for (const marker of [
    '# Installed by tools/install_hooks.sh.',
    '# Installed by pests hooks install.',
  ]) {
    const { root, hook } = hooksRepo()
    writeFileSync(hook, `#!/bin/sh\n${marker}\nexec old\n`)
    expect(install(root).data).toMatchObject({ installed: true })
    expect(readFileSync(hook, 'utf8')).not.toContain('exec old')
  }
})

test("another installer's hook that runs the gate is kept, without a warning", () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, "if [ -x 'tools/dev' ]; then exec 'tools/dev' verify --quiet; fi")
  const result = install(root)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({ installed: false, kept: hook })
  expect(String(result.data['reason'])).toContain('runs the gate too')
  expect(result.data['warning']).toBeUndefined()
  expect(readFileSync(hook, 'utf8')).toBe(text)
})

test('a hook naming the gate only in a comment is kept with a warning', () => {
  const { root, hook } = hooksRepo()
  const text = foreign(hook, '# Unlike tools/dev verify, this lints only.\nexec lint')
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
