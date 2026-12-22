import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined, packageRoot, useFixtures, withGodot, testLimitMs } from '../support/fixtures.ts'

await loadOperations()

// The real engine runs gd/shot_camera.gd headless, so this skips where no Godot is on PATH; the
// dev shell, where CI's engine-tests job runs, gives it one.
const fixtures = useFixtures()

type Vector = readonly [number, number, number]
const vector = z.tuple([z.number(), z.number(), z.number()])
const cameraShape = z.looseObject({
  name: z.string(),
  x: vector,
  y: vector,
  z: vector,
  reference: vector.optional(),
})
type Camera = z.infer<typeof cameraShape>

const north: Vector = [0, 0, -1]

/**
 * The largest difference between two vectors' components.
 * @param a - The first.
 * @param b - The second.
 * @returns The largest difference between two vectors' components.
 */
function distance(a: Vector, b: Vector): number {
  return Math.max(...a.map((value, index) => Math.abs(value - (b[index] ?? 0))))
}

/**
 * Each look's camera basis, as gd/shot_camera.gd gives it on the real engine.
 * @returns Each look's camera basis, as gd/shot_camera.gd gives it on the real engine.
 */
async function cameras(): Promise<ReadonlyMap<string, Camera>> {
  const f = fixtures({
    'project.godot': 'config_version=5\n',
    'shot_camera.gd': readFileSync(join(packageRoot, 'gd', 'shot_camera.gd'), 'utf8'),
    'probe.gd': readFileSync(join(import.meta.dirname, 'fixtures', 'shot_camera_probe.gd'), 'utf8'),
  })
  const forward = ['--path', '.', '-s', 'res://probe.gd']
  const result = await execute('engine run', { forward, grep: '^CAMERA ' }, f.ws.root)
  expect(result.error).toBeNull()
  const { lines } = z.looseObject({ lines: z.array(z.string()) }).parse(result.data)
  const parsed = lines.map((line) => cameraShape.parse(JSON.parse(line.slice('CAMERA '.length))))
  return new Map(parsed.map((seen) => [seen.name, seen]))
}

/**
 * The camera the probe gave for the named look.
 * @param shots - The shots.
 * @param name - The name.
 * @returns The camera the probe gave for the named look.
 */
function camera(shots: ReadonlyMap<string, Camera>, name: string): Camera {
  return defined(shots.get(name))
}

/**
 * How far each look off vertical rolls from Basis.looking_at(look, UP), by name.
 * @param shots - The shots.
 * @returns How far each look off vertical rolls from Basis.looking_at(look, UP), by name.
 */
function rollFromReference(shots: ReadonlyMap<string, Camera>): Record<string, number> {
  const leaning = [...shots.values()].filter((shot) => shot.reference !== undefined)
  return Object.fromEntries(
    leaning.map((shot) => [shot.name, distance(shot.y, defined(shot.reference))]),
  )
}

withGodot(
  "a shot camera's screen top leans the way its look leans, and points north looking straight",
  async () => {
    const shots = await cameras()
    // Nudged off vertical, the top points along the nudge, as Basis.looking_at(look, UP) has it.
    expect(camera(shots, 'down nudged north').y[2]).toBeLessThan(-0.9)
    expect(camera(shots, 'down nudged south').y[2]).toBeGreaterThan(0.9)
    expect(camera(shots, 'down nudged east').y[0]).toBeGreaterThan(0.9)
    const rolls = rollFromReference(shots)
    expect(Object.keys(rolls).length).toBeGreaterThan(3)
    expect(Math.max(...Object.values(rolls))).toBeLessThan(1e-4)
    // Straight down or up there is no lean: north is at the top, and looking down east is right.
    expect(distance(camera(shots, 'straight down').y, north)).toBeLessThan(1e-6)
    expect(distance(camera(shots, 'straight up').y, north)).toBeLessThan(1e-6)
    expect(camera(shots, 'straight down').x[0]).toBeCloseTo(1)
  },
  testLimitMs,
)
