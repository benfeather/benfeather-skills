// scene bench on the real engine, drawn: a yard that hitches and logs an error once on the way
// through it, and a still view of it that does neither.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect } from 'vitest'
import { z } from 'zod'

import { reportSchema } from '../../src/bench/report.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import {
  drawnRender,
  packageRoot,
  testLimitMs,
  useFixtures,
  withDrawing,
} from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()
const hitchMs = 120

const project = (bench: Readonly<Record<string, unknown>>) =>
  fixtures({
    'project.godot': 'config_version=5\n',
    'yard.gd': readFileSync(join(packageRoot, 'tests/bench/fixtures/yard.gd'), 'utf8'),
    'yard.tscn':
      '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://yard.gd" id="1"]\n\n[node name="Yard" type="Node3D"]\nscript = ExtResource("1")\n',
    'bench.json': JSON.stringify({ scene: 'yard.tscn', warmup: 0.2, ...bench }),
  })

const still = { name: 'still', keys: [{ at: [0, 2, 8], look: [0, 0, 0], hold: 0.5 }] }
const through = {
  name: 'through',
  seconds: 1,
  keys: [
    { at: [0, 2, 4], look: [0, 0, -8] },
    { at: [0, 2, -4], look: [0, 0, -8] },
  ],
}

withDrawing(
  'the bench finds the hitch and the error a scene causes, in the segment that causes them',
  async () => {
    const f = project({ segments: [still, through], targets: { max_ms: 100, errors: 0 } })
    const result = await execute(
      'scene bench',
      { bench: 'bench.json', runs: 2, resolution: '320x180', render: drawnRender },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    const data = z.looseObject({ result: z.string(), report: z.string() }).parse(result.data)
    const report = reportSchema.parse(JSON.parse(readFileSync(data.report, 'utf8')))
    const [quiet, hitching] = report.segments
    expect(quiet?.numbers.errors).toEqual({ median: 0, runs: [0, 0] })
    expect(hitching?.numbers.errors).toEqual({ median: 1, runs: [1, 1] })
    expect(hitching?.log).toEqual([{ line: 'ERROR: the yard lost a crate', count: 2 }])
    for (const run of [1, 2]) {
      const worst = hitching?.hitches.find((hitch) => hitch.run === run)
      expect(worst?.process_ms).toBeGreaterThanOrEqual(hitchMs)
      expect(worst?.ms).toBeGreaterThanOrEqual(worst?.process_ms ?? Infinity)
      // Halfway along: the camera reaches z = 0 half a second into the segment.
      expect(worst?.at_s).toBeGreaterThan(0.4)
    }
    expect(hitching?.numbers.draw_calls?.median).toBeGreaterThan(0)
    expect(data.result).toMatch(/^fail/u)
    expect(report.checks).toContainEqual({
      segment: 'through',
      metric: 'max_ms',
      target: 100,
      verdict: 'fail',
    })
  },
  testLimitMs,
)

withDrawing(
  'a segment that lasts no time is refused before Godot starts',
  async () => {
    const f = project({ segments: [{ name: 'dot', keys: [{ at: [0, 0, 0] }] }] })
    const result = await execute('scene bench', { bench: 'bench.json' }, f.ws.root)
    expect(result.error).toMatchObject({ code: 'INVALID_ARGUMENT' })
    expect(result.error?.message).toContain('Segment dot lasts no time')
  },
  testLimitMs,
)
