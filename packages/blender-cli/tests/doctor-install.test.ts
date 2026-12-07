import { ToolError } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { checkout } from '../src/checkout.ts'
import { doctor } from '../src/doctor.ts'
import type { Session } from '../src/execute.ts'
import { fakeBlender, freePort, session } from './fake.ts'

/** A binary doctor didn't find: why, and the commands that install it. */
const missing = z.object({ error: z.string(), message: z.string(), install: z.array(z.string()) })

/** Each OS blender-cli runs on, with the shape of each command that installs a binary there. */
const oses = [
  { platform: 'darwin', blender: [/^brew install --cask blender$/u] },
  { platform: 'linux', blender: [/^sudo apt install /u, /^nix profile add nixpkgs#/u] },
] as const

/**
 * A session on `platform` with a fake Blender and the stand-in Xvfb beside it on PATH.
 * @param platform - The OS it stands in.
 * @param env - What it sets over that environment.
 * @returns The session.
 */
function on(platform: NodeJS.Platform, env: Readonly<Record<string, string>> = {}): Session {
  const base = session(fakeBlender())
  return { ...base, platform, env: { ...base.env, ...env } }
}

/**
 * What doctor fails with in `s`.
 * @param s - The session doctor runs in.
 * @returns The ToolError it throws.
 */
async function failure(s: Session): Promise<ToolError> {
  const error: unknown = await doctor(s, checkout(s.cwd), await freePort()).catch(
    (thrown: unknown) => thrown,
  )
  if (!(error instanceof ToolError)) throw new TypeError(`doctor did not fail: ${String(error)}`)
  return error
}

/**
 * Whether `message` names each of `commands` in backticks.
 * @param message - The message.
 * @param commands - The commands it should name.
 */
function namesEach(message: string, commands: readonly string[]): void {
  for (const command of commands) expect(message).toContain(`\`${command}\``)
}

describe.each(oses)('doctor on $platform', ({ platform, blender }) => {
  it('with Blender missing, fails BLENDER_NOT_FOUND naming the commands that install it', async () => {
    const error = await failure(on(platform, { BLENDER: '/nonexistent/blender', PATH: '' }))
    expect(error.code).toBe('BLENDER_NOT_FOUND')
    const report = z.object({ blender: missing }).loose().parse(error.details)
    const install = report.blender.install
    expect(install).toHaveLength(blender.length)
    for (const [i, shape] of blender.entries()) expect(install[i]).toMatch(shape)
    namesEach(error.message, install)
    expect(report).toMatchObject({ gui: { reachable: false }, slots: expect.anything() })
  })

  it('with a Blender too old, reports it and passes', async () => {
    const s = on(platform, { BLENDER: fakeBlender('4.2') })
    const report = await doctor(s, checkout(s.cwd), await freePort())
    expect(report['blender']).toMatchObject({ error: 'BLENDER_TOO_OLD' })
    expect(report['blender']).not.toHaveProperty('install')
  })
})

describe('Xvfb, which GUI Blender opens on on Linux', () => {
  it('is found on PATH on Linux, and not looked for on macOS', async () => {
    const linux = on('linux')
    expect(await doctor(linux, checkout(linux.cwd), await freePort())).toMatchObject({
      xvfb: expect.stringMatching(/\/Xvfb$/u),
    })
    const mac = on('darwin')
    expect(await doctor(mac, checkout(mac.cwd), await freePort())).not.toHaveProperty('xvfb')
  })

  it('missing on Linux, is reported with the commands that install it, and doctor passes', async () => {
    const s = on('linux', { PATH: '' })
    const report = await doctor(s, checkout(s.cwd), await freePort())
    const xvfb = missing.parse(report['xvfb'])
    expect(xvfb.error).toBe('DISPLAY_UNAVAILABLE')
    expect(xvfb.install).toEqual([
      expect.stringMatching(/^sudo apt install /u),
      expect.stringMatching(/^nix profile add nixpkgs#/u),
    ])
    namesEach(xvfb.message, xvfb.install)
  })
})
