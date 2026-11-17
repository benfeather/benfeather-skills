// The selftest's checks: godot-dev's commands run on the fixture, each against its verdict.
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { git } from './core/context.ts'
import { negatives, write } from './selftest-fixture.ts'
import type { Checker } from './selftest-tally.ts'

/** Shots each with a size and a luminance spread showing it is no blank image. */
function drawnShots(count: number) {
  return (data: unknown): string | null => {
    const shots = (data as { shots?: string[] }).shots ?? []
    if (shots.length !== count) return `${shots.length} shots, wanted ${count}`
    const blank = shots.filter((shot) => {
      const spread = /std ([\d.]+)/u.exec(shot)?.[1]
      return spread === undefined || Number(spread) < 1
    })
    return blank.length > 0 ? `blank: ${blank.join(' | ')}` : null
  }
}

const hasGpu = () =>
  ['/run/opengl-driver/share/vulkan/icd.d', '/usr/share/vulkan/icd.d', '/etc/vulkan/icd.d'].some(
    (dir) => existsSync(dir) && readdirSync(dir).some((file) => /nvidia.*json$/u.test(file)),
  ) || (process.env['GODOT_DEV_VULKAN_GPU'] ?? '') !== ''

export function engineChecks(tally: Checker): void {
  tally.expect('import builds the import cache', ['import'], { ok: true })
  // The import gives each script its .uid, which a project commits.
  git(tally.root, ['add', '.'])
  git(tally.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Import'])
  tally.expect('doctor reports', ['doctor'], { ok: true })
  tally.expect(
    'engine run fails a script error despite exit 0',
    ['engine', 'run', '--', '--headless', '-s', 'res://tools/boom.gd'],
    { ok: false, code: 'ENGINE_ERROR', has: ['boom'] },
  )
  tally.expect(
    'engine run fails a nonzero exit',
    ['engine', 'run', '--', '--headless', '-s', 'res://tools/exit3.gd'],
    { ok: false, code: 'PROCESS_FAILED' },
  )
  tally.expect(
    'engine run stops a hung run at its timeout',
    ['engine', 'run', '--timeout', '8', '--', '--headless', '-s', 'res://tools/hang.gd'],
    { ok: false, code: 'PROCESS_TIMEOUT' },
  )
  tally.expect(
    'engine run loads a -s script once the autoloads are up',
    ['engine', 'run', '--', '--headless', '-s', 'res://tools/reach.gd'],
    { ok: true, has: ['value=7'] },
  )
}

export function checkChecks(tally: Checker): void {
  write(tally.root, negatives)
  tally.expect(
    'check types fails a script that does not compile',
    ['check', 'types', 'negative/broken.gd'],
    {
      ok: false,
      has: ['undefined_name'],
    },
  )
  tally.expect(
    'check types fails a warning, as the gate does',
    ['check', 'types', 'negative/warned.gd'],
    {
      ok: false,
      has: ['unused'],
    },
  )
  rmSync(join(tally.root, 'negative'), { recursive: true, force: true })
  tally.expect(
    'check types passes clean scripts',
    ['check', 'types', 'uses_bus.gd', 'spinner.gd'],
    {
      ok: true,
    },
  )
}

export function gutChecks(tally: Checker, gut: boolean): void {
  if (!gut) {
    tally.record(
      'SKIP',
      'test (GUT)',
      'pass --gut DIR or set GODOT_DEV_GUT to an addons/gut folder',
    )
    return
  }
  tally.expect('test passes a passing GUT test', ['test', 'pass'], { ok: true })
  tally.expect('test fails a failing GUT test', ['test', 'fail'], {
    ok: false,
    has: ['one is not two'],
  })
}

function inspectChecks(tally: Checker): void {
  tally.expect(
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

/** The GPU shot, when the machine has a GPU's Vulkan driver; else a SKIP. */
function gpuShotCheck(tally: Checker): void {
  if (hasGpu())
    tally.expect(
      'scene shot draws on the GPU',
      ['scene', 'shot', 'world.tscn', '--render', 'gpu', '--resolution', '640x360'],
      {
        ok: true,
        data: (data) =>
          String((data as { renderer?: string }).renderer).includes('llvmpipe')
            ? 'drew on llvmpipe, not the GPU'
            : drawnShots(1)(data),
      },
    )
  else
    tally.record(
      'SKIP',
      'scene shot on the GPU',
      'no NVIDIA Vulkan driver (set GODOT_DEV_VULKAN_GPU)',
    )
}

function shotChecks(tally: Checker): void {
  tally.expect(
    'scene shot draws non-blank PNGs in software, with a sheet',
    [
      'scene',
      'shot',
      'world.tscn',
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
    { ok: true, has: ['sheet.png', 'llvmpipe'], data: drawnShots(2) },
  )
  tally.expect(
    'scene shot draws a 2D scene',
    ['scene', 'shot', 'flat.tscn', '--camera', 'Camera', '--resolution', '400x300'],
    {
      ok: true,
      data: drawnShots(1),
    },
  )
  tally.expect(
    'scene shot runs a setup script first',
    ['scene', 'shot', 'world.tscn', '--setup', 'tools/raise.gd', '--resolution', '320x180'],
    {
      ok: true,
      data: drawnShots(1),
    },
  )
  tally.expect(
    'scene shot fails a camera the scene lacks',
    ['scene', 'shot', 'world.tscn', '--camera', 'Nowhere'],
    {
      ok: false,
      code: 'SCENE_SHOT_FAILED',
      has: ['no Camera3D or Camera2D at Nowhere'],
    },
  )
  gpuShotCheck(tally)
}

export function sceneChecks(tally: Checker): void {
  inspectChecks(tally)
  shotChecks(tally)
  tally.expect(
    'scene movie writes an mp4 and a frame strip',
    [
      'scene',
      'movie',
      'world.tscn',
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
  tally.expect(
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
}

/** The trace's spikes: exactly one, position.x's, at the box's jump. */
function oneJump(data: unknown): string | null {
  const { spikes, shown } = data as { spikes: number; shown: string[] }
  const jump = shown.find((line) => line.includes('Spinner.position.x'))
  if (jump === undefined || !/^frame 4[45] /u.test(jump))
    return `no jump at frame 44 or 45: ${shown.join(' | ')}`
  return spikes === 1 ? null : `${spikes} spikes, wanted 1: ${shown.join(' | ')}`
}

/** No command changed a tracked file or left an untracked one outside the ignored .godot and .tmp. */
export function leftNothing(tally: Checker): void {
  const changed = git(tally.root, ['status', '--porcelain', '--untracked-files=all'])
    .split('\n')
    .filter((line) => line !== '')
  tally.record(
    changed.length > 0 ? 'FAIL' : 'PASS',
    'no command leaves files outside .godot/ and .tmp/',
    changed.slice(0, 6).join(', '),
  )
}
