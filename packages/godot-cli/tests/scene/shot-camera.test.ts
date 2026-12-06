import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { isolation, packageRoot, useFixtures } from '../support/fixtures.ts'

// The real engine runs gd/shot_camera.gd headless, so this skips where no Godot is on PATH; the
// toolset's check in nix flake check gives it one.
const canRun = isolation && Bun.which(process.env['GODOT'] ?? 'godot') !== null
const fixtures = useFixtures()

type Vector = readonly [number, number, number]
type Camera = Readonly<{ name: string; x: Vector; y: Vector; z: Vector; reference?: Vector }>

const north: Vector = [0, 0, -1]

/** The largest difference between two vectors' components. */
function distance(a: Vector, b: Vector): number {
  return Math.max(...a.map((value, index) => Math.abs(value - (b[index] ?? 0))))
}

/** Each look's camera basis, as gd/shot_camera.gd gives it on the real engine. */
async function cameras(): Promise<ReadonlyMap<string, Camera>> {
  const f = fixtures({
    'project.godot': 'config_version=5\n',
    'shot_camera.gd': readFileSync(join(packageRoot, 'gd', 'shot_camera.gd'), 'utf8'),
    'probe.gd': readFileSync(join(import.meta.dirname, 'fixtures', 'shot_camera_probe.gd'), 'utf8'),
  })
  const forward = ['--path', '.', '-s', 'res://probe.gd']
  const result = await execute('engine run', { forward, grep: '^CAMERA ' }, f.ws.root)
  expect(result.error).toBeNull()
  const { lines } = result.data as { lines: string[] }
  const parsed = lines.map((line) => JSON.parse(line.slice('CAMERA '.length)) as Camera)
  return new Map(parsed.map((camera) => [camera.name, camera]))
}

it.skipIf(!canRun)(
  "a shot camera's screen top leans the way its look leans, and points north looking straight",
  async () => {
    const shots = await cameras()
    const top = (name: string): Vector => shots.get(name)?.y ?? [0, 0, 0]
    // Nudged off vertical, the top points along the nudge, as Basis.looking_at(look, UP) has it.
    expect(top('down nudged north')[2]).toBeLessThan(-0.9)
    expect(top('down nudged south')[2]).toBeGreaterThan(0.9)
    expect(top('down nudged east')[0]).toBeGreaterThan(0.9)
    for (const camera of shots.values())
      if (camera.reference !== undefined)
        expect(distance(camera.y, camera.reference), camera.name).toBeLessThan(1e-4)
    // Straight down or up there is no lean: north is at the top, and looking down east is right.
    expect(distance(top('straight down'), north)).toBeLessThan(1e-6)
    expect(distance(top('straight up'), north)).toBeLessThan(1e-6)
    expect(shots.get('straight down')?.x[0]).toBeCloseTo(1)
  },
  120_000,
)
