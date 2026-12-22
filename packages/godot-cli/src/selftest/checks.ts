// The selftest's checks: godot-cli's commands run on the fixture, each against its verdict.
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'

import { negatives, write } from './fixture.ts'
import { rigChecks } from './rig.ts'
import type { Checker } from './tally.ts'
import { drawnOnGpu, drawnShots, oneJump } from './verdicts.ts'

const vulkanDrivers = [
  '/run/opengl-driver/share/vulkan/icd.d',
  '/usr/share/vulkan/icd.d',
  '/etc/vulkan/icd.d',
]

/**
 * Whether the machine draws on a GPU: a Mac always, else with an NVIDIA Vulkan driver in one of
 * the folders, or GODOT_CLI_VULKAN_GPU set.
 *
 * @param env - The environment.
 * @param folders - The folders Vulkan reads its drivers from.
 * @returns Whether to take the GPU shot.
 */
export function hasGpu(env: Readonly<NodeJS.ProcessEnv>, folders = vulkanDrivers): boolean {
  if (process.platform === 'darwin' || (env['GODOT_CLI_VULKAN_GPU'] ?? '') !== '') return true
  return folders.some(
    (dir) => existsSync(dir) && readdirSync(dir).some((file) => /nvidia.*json$/u.test(file)),
  )
}

export async function importCheck(tally: Checker): Promise<void> {
  await tally.expect('import builds the import cache', ['import'], { ok: true })
  // The import gives each script its .uid, which a project commits.
  git(tally.root, ['add', '.'])
  git(tally.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '--allow-empty', '-qm', 'Import'])
}

export async function engineChecks(tally: Checker): Promise<void> {
  await tally.expect('doctor reports', ['doctor'], { ok: true })
  await tally.expect(
    'engine run fails a script error despite exit 0',
    ['engine', 'run', '--', '--headless', '-s', 'res://tools/boom.gd'],
    { ok: false, code: 'ENGINE_ERROR', has: ['boom'] },
  )
  await tally.expect(
    'engine run fails a nonzero exit',
    ['engine', 'run', '--', '--headless', '-s', 'res://tools/exit3.gd'],
    { ok: false, code: 'PROCESS_FAILED' },
  )
  await tally.expect(
    'engine run stops a hung run at its timeout',
    ['engine', 'run', '--timeout', '8', '--', '--headless', '-s', 'res://tools/hang.gd'],
    { ok: false, code: 'PROCESS_TIMEOUT' },
  )
  await tally.expect(
    'engine run loads a -s script once the autoloads are up',
    ['engine', 'run', '--', '-s', 'res://tools/reach.gd'],
    { ok: true, has: ['value=7'] },
  )
}

export async function checkChecks(tally: Checker): Promise<void> {
  write(tally.root, negatives)
  await tally.expect(
    'check types fails a script that does not compile',
    ['check', 'types', 'negative/broken.gd'],
    {
      ok: false,
      has: ['undefined_name'],
    },
  )
  await tally.expect(
    'check types fails a warning, as the gate does',
    ['check', 'types', 'negative/warned.gd'],
    {
      ok: false,
      has: ['unused'],
    },
  )
  rmSync(join(tally.root, 'negative'), { recursive: true, force: true })
  await tally.expect(
    'check types passes clean scripts',
    ['check', 'types', 'uses_bus.gd', 'spinner.gd'],
    {
      ok: true,
    },
  )
}

export async function gutChecks(tally: Checker, gut: boolean): Promise<void> {
  if (!gut) {
    tally.record(
      'SKIP',
      'test (GUT)',
      'pass --gut DIR or set GODOT_CLI_GUT to an addons/gut folder',
    )
    return
  }
  await tally.expect(
    'test passes a GUT test, returning its print() through grep and keeping its res://.tmp scratch',
    ['test', 'pass', '--grep', 'printed by a test'],
    { ok: true, has: ['selftest: printed by a test', 'scratch'] },
  )
  await tally.expect('test fails a failing GUT test', ['test', 'fail'], {
    ok: false,
    has: ['one is not two'],
  })
}

async function inspectChecks(tally: Checker): Promise<void> {
  await tally.expect(
    'scene inspect reads the tree and connections',
    ['scene', 'inspect', 'world.tscn', '--props'],
    {
      ok: true,
      has: [
        '%Spinner (MeshInstance3D) res://spinner.gd [movers]',
        '<- res://prop.tscn',
        'Timer.timeout -> Spinner._on_tick',
        'mesh = ',
      ],
    },
  )
}

/**
 * The GPU shot, when the machine has a GPU's Vulkan driver; else a SKIP.
 * @param tally - The tally.
 * @param gpu - Whether it uses the GPU.
 */
async function gpuShotCheck(tally: Checker, gpu: boolean): Promise<void> {
  if (gpu)
    await tally.expect(
      'scene shot draws on the GPU',
      ['scene', 'shot', 'world.tscn', '--render', 'gpu', '--resolution', '640x360'],
      { ok: true, data: drawnOnGpu },
    )
  else
    tally.record(
      'SKIP',
      'scene shot on the GPU',
      'no NVIDIA Vulkan driver (set GODOT_CLI_VULKAN_GPU)',
    )
}

/** What a machine draws with: software Vulkan, which macOS has none of, and a GPU. */
export interface Draws {
  readonly software: boolean
  readonly gpu: boolean
}

export async function drawnChecks(tally: Checker, draws: Draws): Promise<void> {
  const render = ['--render', draws.software ? 'software' : 'gpu']
  await shotChecks(tally, draws, render)
  await tally.expect(
    'scene movie writes an mp4 and a frame strip',
    [
      'scene',
      'movie',
      'world.tscn',
      ...render,
      '--seconds',
      '2',
      '--fps',
      '20',
      '--strip',
      '0.5:1',
      '--resolution',
      '320x180',
    ],
    { ok: true, has: ['movie.mp4', 'strip.png', 'frames 10-19, 8 per row, 2 rows'] },
  )
  await gpuShotCheck(tally, draws.gpu)
}

async function shotChecks(tally: Checker, draws: Draws, render: readonly string[]): Promise<void> {
  await tally.expect(
    `scene shot draws non-blank PNGs${draws.software ? ' in software' : ''}, with a sheet`,
    [
      'scene',
      'shot',
      'world.tscn',
      ...render,
      '--camera',
      'Camera',
      '--at',
      '0,4,8',
      '--look',
      '0,0,0',
      '--resolution',
      '640x360',
      '--sheet',
    ],
    {
      ok: true,
      has: ['sheet.png', ...(draws.software ? ['llvmpipe'] : [])],
      data: drawnShots(2),
    },
  )
  await tally.expect(
    'scene shot draws a 2D scene',
    ['scene', 'shot', 'flat.tscn', ...render, '--camera', 'Camera', '--resolution', '400x300'],
    {
      ok: true,
      data: drawnShots(1),
    },
  )
  await tally.expect(
    'scene shot runs a setup script first',
    [
      'scene',
      'shot',
      'world.tscn',
      ...render,
      '--setup',
      'tools/raise.gd',
      '--resolution',
      '320x180',
    ],
    {
      ok: true,
      data: drawnShots(1),
    },
  )
  await tally.expect(
    'scene shot fails a camera the scene lacks',
    ['scene', 'shot', 'world.tscn', ...render, '--camera', 'Nowhere'],
    {
      ok: false,
      code: 'SCENE_SHOT_FAILED',
      has: ['no Camera3D or Camera2D at Nowhere'],
    },
  )
}

export async function readChecks(tally: Checker): Promise<void> {
  await inspectChecks(tally)
  await tally.expect(
    "scene trace catches the box's one-frame jump",
    [
      'scene',
      'trace',
      'world.tscn',
      '--channel',
      'Spinner:position,rotation',
      '--frames',
      '90',
      '--fixed-fps',
      '60',
    ],
    { ok: true, has: ['Spinner.position.x', 'Spinner.rotation.y'], data: oneJump },
  )
  await rigChecks(tally)
}

/**
 * No command changed a tracked file or left an untracked one outside the ignored .godot and .tmp.
 * @param tally - The tally.
 * @param roots - Every checkout the commands ran in.
 */
export function leftNothing(tally: Checker, roots: readonly string[]): void {
  const changed = roots.flatMap((root) =>
    git(root, ['status', '--porcelain', '--untracked-files=all'])
      .split('\n')
      .filter((line) => line !== ''),
  )
  tally.record(
    changed.length > 0 ? 'FAIL' : 'PASS',
    'no command leaves files outside .godot/ and .tmp/',
    changed.slice(0, 6).join(', '),
  )
}
