import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { type Exec, spawnExec } from '../src/exec.ts'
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

  it('shows a program and a file of TLS roots that lie in the store, as NixOS keeps them', async () => {
    const [folder, roots] = [join(scratch, 'rooted'), join(scratch, 'roots.pem')]
    const inStore = await realpath(Bun.which('bash', { PATH }) ?? '')
    expect(inStore).toMatch(/^\/nix\/store\//u)
    await Promise.all([mkdir(folder), symlink(inStore, roots)])
    const sealing = await bubblewrapSeal('linux')(
      request({
        folders: [folder],
        tmpDir: folder,
        program: 'bash',
        env: { PATH, SSL_CERT_FILE: roots },
      }),
    )
    if ('refusal' in sealing) throw new Error(sealing.refusal)
    const read = await sealing.exec(['bash', '-c', 'head -c 4 "$SSL_CERT_FILE" | wc -c'])
    expect(read.stdout.trim()).toBe('4')
  })
})

describe('bubblewrapSeal where it can’t seal', () => {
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

  it('refuses another system', async () => {
    const { exec, seal } = { exec: spawnExec, seal: bubblewrapSeal('darwin') }
    expect(await whyUnsealed(fakeHarness, { exec, seal, parentEnv: { PATH } })).toMatch(/darwin/u)
  })

  it('refuses a machine without bwrap', async () => {
    expect(await bubblewrapSeal('linux')(request({ env: {} }))).toMatchObject({
      refusal: expect.stringContaining('needs bwrap'),
    })
  })

  it('refuses a program that is not there', async () => {
    const sealing = await bubblewrapSeal('linux')(
      request({ program: 'no-such-agent', env: { PATH: stubbed } }),
    )
    expect(sealing).toMatchObject({ refusal: expect.stringContaining('no-such-agent') })
  })

  it.each(['bwrap', 'nix-store'])('refuses when %s fails, saying what it said', async (program) => {
    // A folder of the store, so that a machine without Nix asks for a closure too
    const env = { PATH: `${stubbed}:/nix/store/x/bin` }
    expect(await bubblewrapSeal('linux')(request({ env, exec: failing(program) }))).toMatchObject({
      refusal: expect.stringContaining(`${program} fell over`),
    })
  })

  it('passes a machine whose bwrap runs', async () => {
    const context = { exec: failing('nothing'), seal: bubblewrapSeal('linux') }
    const parentEnv = { PATH: stubbed, HOME: undefined }
    expect(await whyUnsealed(fakeHarness, { ...context, parentEnv })).toBeNull()
  })
})
