// doctor reports the format and lint commands the gate can use, resolved where the gate runs them.
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { cli, fakes } from '../support/fakes.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * An executable script at `path` that does nothing.
 * @param path - The path.
 * @param body - The body.
 */
function stub(path: string, body = 'exit 0'): void {
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o755)
}

// The machine's PATH without gdtoolkit (CI installs it, as a dev shell does), so only a test's own
// folders give gdformat and gdlint
const machinePath = (ownEnv()['PATH'] ?? '')
  .split(':')
  .filter((dir) => !existsSync(join(dir, 'gdlint')) && !existsSync(join(dir, 'gdformat')))
  .join(':')

// What `nix develop` does with an unbuilt shell when told it may not build: it fails.
const refuseBuild = `case " $* " in *" --offline "*) echo "error: cannot build nix-shell-env (max-jobs = 0)" >&2; exit 1 ;; esac\n`

/**
 * A checkout whose profile enters Nix, and a nix whose shell alone has gdformat and gdlint; an
 * unbuilt shell enters only where nix may build it.
 * @param options - Its options.
 * @param options.built - The built.
 * @returns A checkout whose profile enters Nix, and a nix whose shell alone has gdformat and
 *   gdlint.
 */
function devShellTools({ built = true } = {}) {
  const f = fixture({
    'project.godot': '[application]\n',
    'godot-cli.json': JSON.stringify({ version: 1, devShell: 'nix' }),
  })
  cleanup.push(f.close)
  const fake = fakes()
  cleanup.push(fake.close)
  const shellBin = join(fake.dir, 'shell-bin')
  const nixBin = join(fake.dir, 'nix-bin')
  mkdirSync(shellBin)
  mkdirSync(nixBin)
  stub(join(shellBin, 'gdformat'))
  stub(join(shellBin, 'gdlint'))
  stub(
    join(nixBin, 'nix'),
    `${built ? '' : refuseBuild}while [ "$#" -gt 0 ] && [ "$1" != --command ]; do shift; done\nshift\nPATH="${shellBin}:$PATH" GODOT_CLI_SHELL=1 exec "$@"`,
  )
  const env = fake.env({ PATH: `${nixBin}:${machinePath}` })
  return { f, env, shellBin, path: `${nixBin}:${machinePath}` }
}

it('doctor finds the format and lint commands in the dev shell, as the gate does', () => {
  const { f, env, shellBin } = devShellTools()
  const result = cli(f.ws.root, ['doctor'], env)
  expect(result.data).toMatchObject({
    capabilities: {
      gdformat: { available: true, from: 'dev shell', path: join(shellBin, 'gdformat') },
      gdlint: { available: true, from: 'dev shell', path: join(shellBin, 'gdlint') },
    },
  })
})

it('doctor finds them on PATH when the checkout has no dev shell', () => {
  const { f, env, shellBin, path } = devShellTools()
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none' }))
  const onPath = cli(f.ws.root, ['doctor'], { ...env, PATH: `${shellBin}:${path}` })
  expect(onPath.data).toMatchObject({
    capabilities: { gdlint: { available: true, from: 'PATH', path: join(shellBin, 'gdlint') } },
  })
  const missing = cli(f.ws.root, ['doctor'], env)
  expect(missing.data).toMatchObject({
    capabilities: { gdlint: { available: false, from: 'PATH', install: expect.any(Array) } },
  })
})

it("doctor probes the dev shell's Godot, as engine runs do, not the caller's PATH's", () => {
  const { f, env, shellBin, path } = devShellTools()
  const hostBin = join(f.ws.root, '.tmp/host-bin')
  mkdirSync(hostBin, { recursive: true })
  stub(join(shellBin, 'godot'), 'echo 4.8.stable.nixpkgs.6b1d9928d')
  stub(join(hostBin, 'godot'), 'echo 4.7.2.stable.official.abc123')
  const { GODOT: _fake, ...unpinned } = env
  const result = cli(f.ws.root, ['doctor'], { ...unpinned, PATH: `${hostBin}:${path}` })
  expect(result.data).toMatchObject({
    capabilities: { godot: { available: true, version: '4.8.0', from: 'dev shell' } },
  })
})

it('doctor never builds the dev shell: an unbuilt one reports the tools unavailable, with why', () => {
  const { f, env } = devShellTools({ built: false })
  const result = cli(f.ws.root, ['doctor'], env)
  expect(result.data).toMatchObject({
    capabilities: {
      gdlint: { available: false, from: 'dev shell' },
      godot: { available: false, from: 'dev shell', reason: expect.any(String) },
    },
  })
  expect(JSON.stringify(result.data)).toMatch(/"gdlint":\{[^}]*"error":"[^"]+"/u)
  // Building the dev shell is its fix, not installing gdtoolkit
  expect(result.data).not.toHaveProperty(['capabilities', 'gdlint', 'install'])
  expect(result.data).not.toHaveProperty(['capabilities', 'godot', 'install'])
  const dev = cli(f.ws.root, ['doctor', '--dev'], env)
  expect(dev.error).toMatchObject({ code: 'DEVSHELL_UNAVAILABLE' })
})

it('doctor run inside the dev shell takes the commands from its PATH as the dev shell gives them', () => {
  const { f, env, shellBin, path } = devShellTools()
  const inside = cli(f.ws.root, ['doctor'], {
    ...env,
    PATH: `${shellBin}:${path}`,
    GODOT_CLI_SHELL: '1',
  })
  expect(inside.data).toMatchObject({
    capabilities: {
      gdlint: { available: true, from: 'dev shell', path: join(shellBin, 'gdlint') },
    },
  })
})
