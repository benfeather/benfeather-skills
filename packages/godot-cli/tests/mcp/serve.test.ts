import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { usesNix } from '../../src/core/dev-shell.ts'
import { shellOutcome } from '../../src/mcp/dev-shell.ts'
import { serve, serverEntry } from '../../src/mcp/serve.ts'
import { fakes } from '../support/fakes.ts'
import { fixture, until } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * Sets environment variables (undefined removes one) until the test ends.
 * @param values - The values.
 */
function environment(values: Readonly<Record<string, string | undefined>>): void {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, ownEnv()[key]]))
  const apply = (from: Readonly<Record<string, string | undefined>>) => {
    for (const [key, value] of Object.entries(from))
      if (value === undefined) delete ownEnv()[key]
      else ownEnv()[key] = value
  }
  apply(values)
  cleanup.push(() => {
    apply(saved)
  })
}

/**
 * A checkout whose godot-cli.json picks a dev shell, and a server entry that exits at once.
 * @param devShell - The dev shell.
 * @returns A checkout whose godot-cli.json picks a dev shell, and a server entry that exits at
 *   once.
 */
function godotCheckout(devShell: string) {
  const f = fixture({ 'server.mjs': "console.error('fake server up')\n" })
  cleanup.push(f.close)
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell, editor: {} }))
  environment({
    GODOT_CLI_GODOT_MCP_SERVER: join(f.ws.root, 'server.mjs'),
    IN_NIX_SHELL: undefined,
    GODOT_CLI_SHELL: undefined,
    GODOT_CLI_NO_NIX: undefined,
  })
  const exitCode = process.exitCode
  cleanup.push(() => {
    process.exitCode = exitCode
  })
  return { ws: f.ws, log: () => readFileSync(join(f.ws.root, '.tmp/logs/mcp.log'), 'utf8') }
}

it('serve names the servers it knows, and the Godot bridge stays out of worktrees', async () => {
  const f = fixture()
  cleanup.push(f.close)
  for (const kind of ['repo', 'nope', undefined])
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
    await expect(serve(kind, f.ws)).rejects.toThrow('The MCP server is godot')
  await expect(serve('godot', { ...f.ws, isWorktree: true })).rejects.toThrow('main checkout')
})

it('the Godot server starts without a dev shell where none is wanted, and logs its exit', async () => {
  const { ws, log } = godotCheckout('none')
  await serve('godot', ws)
  expect(process.exitCode).toBe(0)
  expect(log()).toMatch(/starting\n.*dev shell not needed\n.*server started \(pid \d+\)\n/u)
  expect(log()).toContain('fake server up')
  expect(log()).toContain('server exited (code 0)')
})

it('the Godot server enters the dev shell online when the offline try fails', async () => {
  const fake = fakes()
  cleanup.push(fake.close)
  const { ws, log } = godotCheckout('nix')
  environment({ PATH: `${fake.bin}:${ownEnv()['PATH']}`, FAKE_NIX_OFFLINE_SLEEP: '0' })
  await serve('godot', ws)
  expect(log()).toContain('dev shell not ready offline (exit 1); entering it online')
  expect(log()).toContain('dev shell ready online')
  expect(log()).toContain('server exited (code 0)')
})

it('the Godot server enters the dev shell offline when it can, keeping an LSP port the shell sets', async () => {
  const fake = fakes()
  cleanup.push(fake.close)
  const { ws, log } = godotCheckout('nix')
  environment({
    PATH: `${fake.bin}:${ownEnv()['PATH']}`,
    FAKE_NIX_OFFLINE_OK: '1',
    GODOT_MCP_LSP_PORT: '6123',
  })
  await serve('godot', ws)
  expect(log()).toContain('dev shell ready offline')
})

it('the Godot server fails when the dev shell fails online too', async () => {
  const fake = fakes()
  cleanup.push(fake.close)
  const { ws, log } = godotCheckout('nix')
  environment({ PATH: `${fake.bin}:${ownEnv()['PATH']}`, FAKE_NIX_FAILS: '1' })
  await expect(serve('godot', ws)).rejects.toThrow('Cannot enter the dev shell')
  expect(log()).toContain('no such flake')
})

it('a missing Godot server entry fails, and the start log says why', async () => {
  const { ws, log } = godotCheckout('none')
  environment({ GODOT_CLI_GODOT_MCP_SERVER: join(ws.root, 'missing.mjs') })
  await expect(serve('godot', ws)).rejects.toThrow('rebuild it')
  expect(log()).toContain(`failed: No ${join(ws.root, 'missing.mjs')}`)
})

it('the dev shell is skipped inside it, when turned off or set to none, and otherwise used, inside another Nix shell too', () => {
  const f = fixture()
  cleanup.push(f.close)
  const shell = (devShell: string) => {
    f.write('godot-cli.json', JSON.stringify({ version: 1, devShell }))
    return usesNix(f.ws)
  }
  environment({ IN_NIX_SHELL: undefined, GODOT_CLI_SHELL: undefined, GODOT_CLI_NO_NIX: undefined })
  expect(shell('nix')).toBe(true)
  expect(shell('none')).toBe(false)
  expect(shell('auto')).toBe(false)
  mkdirSync(join(f.ws.root, 'nix'))
  writeFileSync(join(f.ws.root, 'nix/flake.nix'), '{}\n')
  expect(shell('auto')).toBe(true)
  environment({ GODOT_CLI_NO_NIX: '1' })
  expect(shell('nix')).toBe(false)
  // Another project's shell, nix shell or direnv's lacks this flake's tools.
  environment({ GODOT_CLI_NO_NIX: undefined, IN_NIX_SHELL: 'impure' })
  expect(shell('nix')).toBe(true)
  // The flake's own shell marks itself.
  environment({ GODOT_CLI_SHELL: '1' })
  expect(shell('nix')).toBe(false)
})

it("the dev shell's env -0 output becomes its environment, and a failure its last stderr lines", () => {
  expect(shellOutcome(0, 'A=1\0B=x=y\0=skipped\0\0', '')).toEqual({ env: { A: '1', B: 'x=y' } })
  expect(shellOutcome(1, '', 'one\ntwo\nthree\n')).toEqual({ error: 'two / three' })
  expect(shellOutcome(2, '', '  \n')).toEqual({ error: 'exit 2' })
})

it('the Godot server is the pinned one unless GODOT_CLI_GODOT_MCP_SERVER names another', () => {
  expect(existsSync(serverEntry({}))).toBe(true)
  expect(serverEntry({ GODOT_CLI_GODOT_MCP_SERVER: '/x.mjs' })).toBe('/x.mjs')
})

it('a SIGTERM to godot-cli stops the server it runs, which exits by that signal', async () => {
  const { ws, log } = godotCheckout('none')
  writeFileSync(
    join(ws.root, 'server.mjs'),
    "console.error('waiting'); setTimeout(() => {}, 30_000)\n",
  )
  const served = serve('godot', ws)
  await until(() => log().includes('waiting'))
  process.emit('SIGTERM')
  await served
  expect(log()).toContain('server exited (code 1)')
})
