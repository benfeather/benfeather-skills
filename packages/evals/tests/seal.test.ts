import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { type Exec, spawnExec } from '../src/exec.ts'
import { sealFor } from '../src/machine.ts'
import { whyUnsealed } from '../src/run-fixture.ts'
import { bubblewrapSeal, type SealRequest } from '../src/seal.ts'
import { fakeHarness } from './fake-harness.ts'

const PATH = Bun.env['PATH'] ?? ''

let scratch = ''

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'evals-seal-')))
})

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

/**
 * A request to seal `sh`.
 *
 * @param changes - What differs from this machine's.
 * @returns The request.
 */
function request(changes: Partial<SealRequest> = {}): SealRequest {
  return {
    folders: [scratch],
    tmpDir: scratch,
    env: { PATH },
    program: 'sh',
    exec: spawnExec,
    ...changes,
  }
}

describe.skipIf(process.platform !== 'linux')('bubblewrapSeal on Linux', () => {
  it('shows a program from outside the system’s folders, and nothing beside it', async () => {
    const [bin, folder] = [join(scratch, 'elsewhere'), join(scratch, 'only')]
    await Promise.all([mkdir(bin), mkdir(folder)])
    await writeFile(join(bin, 'secret'), 'x')
    await writeFile(join(bin, 'tool'), '#!/bin/sh\nls "$(dirname "$0")"\n', { mode: 0o755 })
    const env = { PATH: `${bin}:${PATH}` }
    const sealing = await bubblewrapSeal('linux')(
      request({ folders: [folder], tmpDir: folder, program: 'tool', env }),
    )
    if ('refusal' in sealing) throw new Error(sealing.refusal)
    expect((await sealing.exec(['tool'])).stdout).toBe('tool\n')
  })
})

describe('a seal on either system', () => {
  it.each([
    ['bwrap', sealFor('linux')],
    ['sandbox-exec', sealFor('darwin')],
  ])('has %s show the store folders the agent needs, and names its shell', async (name, seal) => {
    const bin = join(scratch, `${name}-bin`)
    await mkdir(bin)
    const programs = ['agent', 'bwrap', 'nix-store'].map((file) => join(bin, file))
    await Promise.all(programs.map((file) => writeFile(file, '#!/bin/sh\n', { mode: 0o755 })))
    const ran: Parameters<Exec>[] = []
    const exec: Exec = (...call) => {
      ran.push(call)
      const stdout = call[0][0] === 'nix-store' ? '/nix/store/needed\n' : ''
      return Promise.resolve({ exitCode: 0, stdout, stderr: '' })
    }
    const shell = Bun.which('sh') ?? ''
    const env = { PATH: `${bin}:/elsewhere:/usr/bin`, SHELL: shell }
    const sealing = await seal(request({ program: 'agent', env, exec }))
    if ('refusal' in sealing) throw new Error(sealing.refusal)
    await sealing.exec(['agent', '--flag'])
    const [command = [], options] = ran.at(-1) ?? []
    expect(command[0]).toContain(name)
    expect(command.join('\n')).toContain('/nix/store/needed')
    expect(command.slice(-2)).toEqual([join(bin, 'agent'), '--flag'])
    expect(options?.env).toMatchObject({ SHELL: await realpath(shell) })
    expect(options?.env?.['PATH']).not.toContain('/elsewhere')
  })
})

describe('a seal where it can’t be made', () => {
  let stubbed = ''

  /**
   * Commands on a machine where one program fails.
   *
   * @param program - Its name.
   * @returns Runs commands: that one fails, and any other succeeds and prints nothing.
   */
  function failing(program: string): Exec {
    return ([file = '']) => {
      const exitCode = file.endsWith(program) ? 1 : 0
      return Promise.resolve({ exitCode, stdout: '', stderr: `${program} fell over` })
    }
  }

  beforeAll(async () => {
    const bin = join(scratch, 'stub')
    await mkdir(bin)
    await writeFile(join(bin, 'bwrap'), '#!/bin/sh\n', { mode: 0o755 })
    stubbed = `${bin}:${PATH}`
  })

  it('refuses a system it has no seal for', async () => {
    const { exec, seal } = { exec: spawnExec, seal: sealFor('win32') }
    expect(await whyUnsealed(fakeHarness, { exec, seal, parentEnv: { PATH } })).toMatch(/win32/u)
  })

  it('refuses a machine without bwrap', async () => {
    expect(await bubblewrapSeal('linux')(request({ env: {} }))).toMatchObject({
      refusal: expect.stringContaining('needs bwrap'),
    })
  })

  it.each([
    ['bwrap', sealFor('linux')],
    ['sandbox-exec', sealFor('darwin')],
  ])('refuses with %s a program that is not there', async (_, seal) => {
    const sealing = await seal(request({ program: 'no-such-agent', env: { PATH: stubbed } }))
    expect(sealing).toMatchObject({ refusal: expect.stringContaining('no-such-agent') })
  })

  it.each([
    ['bwrap', sealFor('linux')],
    ['nix-store', sealFor('linux')],
    ['sandbox-exec', sealFor('darwin')],
    ['nix-store', sealFor('darwin')],
  ])('refuses when %s fails, saying what it said', async (program, seal) => {
    // A folder of the store, so that a machine without Nix asks for a closure too
    const env = { PATH: `${stubbed}:/nix/store/x/bin` }
    expect(await seal(request({ env, exec: failing(program) }))).toMatchObject({
      refusal: expect.stringContaining(`${program} fell over`),
    })
  })

  it('passes a machine whose bwrap runs', async () => {
    const context = { exec: failing('nothing'), seal: bubblewrapSeal('linux') }
    const parentEnv = { PATH: stubbed, HOME: undefined }
    expect(await whyUnsealed(fakeHarness, { ...context, parentEnv })).toBeNull()
  })
})
