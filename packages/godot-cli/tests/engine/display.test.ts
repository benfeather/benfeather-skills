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
import { basename, dirname, join } from 'node:path'

// withDisplay starts Xvfb or sway by name, so a stand-in first on PATH plays it: one that prints its
// display (a number, as Xvfb -displayfd does, or a socket's name, as sway's configured exec does)
// and waits, or one that exits first.
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { onPath } from '../../src/core/on-path.ts'
import { vulkanDriver } from '../../src/engine/visuals.ts'
import { betweenNetworks, likeLinux, until } from '../support/fixtures.ts'
import { withLinuxDisplay } from '../support/linux-display.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function standIn(script: string, program = 'Xvfb'): Record<string, string | undefined> {
  const dir = mkdtempSync(join(tmpdir(), 'display-'))
  cleanup.push(dir)
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin', program), `#!/bin/sh\n${script}\n`)
  chmodSync(join(dir, 'bin', program), 0o755)
  writeFileSync(join(dir, 'lvp.json'), '{}')
  return {
    PATH: `${join(dir, 'bin')}:${ownEnv()['PATH']}`,
    GODOT_CLI_VULKAN_SOFTWARE: join(dir, 'lvp.json'),
  }
}

const signal = new AbortController().signal

it('a headless run gets its environment as it is', async () => {
  const env = { A: '1' }
  const given = await withLinuxDisplay({ render: 'headless', env, signal }, (shown) =>
    Promise.resolve(shown),
  )
  expect(given).toBe(env)
})

it('a drawn run plays on the display Xvfb gives, with the chosen Vulkan driver', async () => {
  const env = standIn('echo 99\nexec sleep 600')
  const given = await withLinuxDisplay({ render: 'software', env, signal }, (display) =>
    Promise.resolve(display),
  )
  expect(given).toMatchObject({
    DISPLAY: ':99',
    VK_ICD_FILENAMES: env['GODOT_CLI_VULKAN_SOFTWARE'],
    VK_DRIVER_FILES: env['GODOT_CLI_VULKAN_SOFTWARE'],
  })
  expect(given['WAYLAND_DISPLAY']).toBeUndefined()
})

it('runs drawn at once each get a display of their own', async () => {
  // An Xvfb in a private network, as a scenario's is, sees no other: left to pick, it gives 0
  const env = standIn('case "$1" in :*) echo "${1#:}" ;; *) echo 0 ;; esac\nexec sleep 600')
  const drawn = (inside: (display: string | undefined) => Promise<unknown>) =>
    withLinuxDisplay({ render: 'software', env, signal }, (display) => inside(display['DISPLAY']))
  await drawn((outer) =>
    drawn((inner) => {
      expect(inner).not.toBe(outer)
      return Promise.resolve()
    }),
  )
})

betweenNetworks(
  'a display keeps its socket while others start in networks of their own',
  async () => {
    const real = onPath('Xvfb', ownEnv())
    const env = { ...ownEnv(), ...standIn(`exec unshare -rn ${real} "$@"`) }
    const socket = (display: Readonly<Record<string, string | undefined>>) =>
      statSync(`/tmp/.X11-unix/X${display['DISPLAY']?.slice(1)}`).ino
    await withLinuxDisplay({ render: 'software', env, signal }, async (kept) => {
      const before = socket(kept)
      await Promise.all(
        Array.from({ length: 4 }, () =>
          withLinuxDisplay({ render: 'software', env, signal }, (other) =>
            Promise.resolve(socket(other)),
          ),
        ),
      )
      expect(socket(kept)).toBe(before)
    })
  },
)

it('an Xvfb that exits before it is ready fails the run', async () => {
  const env = standIn('exit 1')
  await expect(
    withLinuxDisplay({ render: 'software', env, signal }, () => Promise.resolve('played')),
  ).rejects.toThrow('Xvfb exited before becoming ready.')
})

it('a drawn run without Xvfb on PATH fails naming each command that installs it', async () => {
  const env = { ...standIn('exit 1'), PATH: '/nonexistent' }
  await expect(
    withLinuxDisplay({ render: 'software', env, signal }, () => Promise.resolve('played')),
  ).rejects.toMatchObject({
    code: 'DISPLAY_UNAVAILABLE',
    message: expect.stringMatching(
      /Xvfb is not on PATH.*`sudo apt install .+` or `nix profile add /u,
    ) as unknown,
  })
})

it('a driver override that names no file fails with RENDERER_UNAVAILABLE', () => {
  expect(() => vulkanDriver('gpu', { GODOT_CLI_VULKAN_GPU: '/nonexistent/nvidia.json' })).toThrow(
    'No matching Vulkan ICD',
  )
})

it('without an override, a mode draws with the first of its drivers in the folders, else fails', () => {
  const dir = mkdtempSync(join(tmpdir(), 'icd-'))
  cleanup.push(dir)
  const folders = ['missing', 'mesa', 'card'].map((name) => join(dir, name))
  mkdirSync(join(dir, 'mesa'))
  mkdirSync(join(dir, 'card'))
  writeFileSync(join(dir, 'mesa', 'radeon_icd.x86_64.json'), '{}')
  writeFileSync(join(dir, 'mesa', 'lvp_icd.x86_64.json'), '{}')
  writeFileSync(join(dir, 'card', 'nvidia_icd.json'), '{}')
  expect(vulkanDriver('software', {}, folders)).toBe(join(dir, 'mesa', 'lvp_icd.x86_64.json'))
  expect(vulkanDriver('gpu', {}, folders)).toBe(join(dir, 'card', 'nvidia_icd.json'))
  expect(() => vulkanDriver('gpu', {}, folders.slice(0, 2))).toThrow('No matching Vulkan ICD')
})

it('an abort once the display is up leaves it to the action, and stops it after', async () => {
  const env = standIn('echo $$ > "$GODOT_CLI_VULKAN_SOFTWARE.pid"\necho 99\nexec sleep 600')
  const pidFile = `${env['GODOT_CLI_VULKAN_SOFTWARE']}.pid`
  const controller = new AbortController()
  let pid = 0
  await withLinuxDisplay({ render: 'software', env, signal: controller.signal }, async () => {
    pid = Number(readFileSync(pidFile, 'utf8'))
    controller.abort()
    await Bun.sleep(200)
    // The copy, stopped by its own run, still has its display while it ends.
    expect(alive(pid)).toBe(true)
  })
  await until(() => !alive(pid))
})

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

// A stand-in sway records its own environment beside the driver it was given, then serves as asked.
const sway = (serve: string) => `env > "$GODOT_CLI_VULKAN_SOFTWARE.sway-env"\n${serve}`

/** The user's session, as an agent's shell inherits it. */
const session = {
  DISPLAY: ':0',
  WAYLAND_DISPLAY: 'wayland-0',
  XDG_RUNTIME_DIR: '/run/user/1000',
  DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus',
}

/**
 * The user's session, with a stand-in sway that serves as `serve` says on PATH.
 * @param serve - The serve.
 * @returns The user's session, with a stand-in sway that serves as `serve` says on PATH.
 */
function swaySession(serve: string): Record<string, string | undefined> {
  return { ...standIn(sway(serve), 'sway'), ...session }
}

likeLinux(
  'display wayland draws on a headless sway in a runtime folder of its own, which no bus reaches, removed after',
  async () => {
    const env = swaySession('echo wayland-7\nexec sleep 600')
    let mode = 0
    const given = await withLinuxDisplay(
      { render: 'software', display: 'wayland', env, signal },
      (display) => {
        mode = statSync(dirname(String(display['WAYLAND_DISPLAY']))).mode & 0o777
        return Promise.resolve(display)
      },
    )
    const socket = String(given['WAYLAND_DISPLAY'])
    const runtime = dirname(socket)
    expect(basename(socket)).toBe('wayland-7')
    expect(given['DISPLAY']).toBeUndefined()
    expect(runtime).not.toBe(session.XDG_RUNTIME_DIR)
    expect(mode).toBe(0o700)
    expect(existsSync(runtime)).toBe(false)
    // The client keeps the user's own session, as on Xvfb, for its memory scope's manager and audio.
    expect(given).toMatchObject({
      XDG_RUNTIME_DIR: session.XDG_RUNTIME_DIR,
      DBUS_SESSION_BUS_ADDRESS: session.DBUS_SESSION_BUS_ADDRESS,
    })
    const server = readFileSync(`${env['GODOT_CLI_VULKAN_SOFTWARE']}.sway-env`, 'utf8')
    expect(server).toContain(`XDG_RUNTIME_DIR=${runtime}\n`)
    expect(server).toContain('WLR_BACKENDS=headless\n')
    expect(server).not.toContain('DBUS_SESSION_BUS_ADDRESS=')
    // Software draws on the CPU alone: sway's renderer touches no card either.
    expect(server).toContain('WLR_RENDERER=pixman\n')
  },
)

likeLinux(
  'a sway that exits before it is ready fails the run and leaves no runtime folder',
  async () => {
    const env = swaySession('exit 1')
    await expect(
      withLinuxDisplay({ render: 'software', display: 'wayland', env, signal }, () =>
        Promise.resolve('played'),
      ),
    ).rejects.toThrow('sway exited before becoming ready.')
    const server = readFileSync(`${env['GODOT_CLI_VULKAN_SOFTWARE']}.sway-env`, 'utf8')
    const runtime = server.replace(/^[\s\S]*?^XDG_RUNTIME_DIR=(.+)$[\s\S]*$/mu, '$1')
    expect(runtime).toMatch(/godot-cli-wayland-[^/\n]+$/u)
    expect(existsSync(runtime)).toBe(false)
  },
)

it('display wayland without sway on PATH fails naming each command that installs it', async () => {
  const env = { ...standIn('exit 1', 'sway'), PATH: '/nonexistent' }
  await expect(
    withLinuxDisplay({ render: 'software', display: 'wayland', env, signal }, () =>
      Promise.resolve('played'),
    ),
  ).rejects.toMatchObject({
    code: 'DISPLAY_UNAVAILABLE',
    message: expect.stringMatching(
      /sway is not on PATH.*`sudo apt install .+` or `nix profile add /u,
    ) as unknown,
  })
})
