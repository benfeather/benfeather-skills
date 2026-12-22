// scene walk on the real engine, drawn, over what moves without a fault: each place holds a thing
// its detectors must let pass and, in a segment of its own, the fault that looks most like it.
import { readFileSync } from 'node:fs'

import { expect } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { drawnRender, useFixtures, withDrawing } from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()
const world = await Bun.file(new URL('./fixtures/walk_moving.gd', import.meta.url)).text()

/** Where walk_moving.gd puts each place's fault. */
const faultX = 200

/** The 'passes' segment moves by what must not flag; the 'fault' segment, by what must. */
type Keys = Readonly<{ passes: readonly object[]; fault: readonly object[] }>

/**
 * Walks a place of walk_moving.gd.
 * @param place - The place.
 * @param keys - Each segment's waypoints.
 * @returns The segments that hold a frame flagged with each kind.
 */
async function flaggedSegments(place: string, keys: Keys): Promise<Record<string, Set<string>>> {
  const f = fixtures({
    'project.godot': 'config_version=5\n',
    'moving.gd': world,
    // Where the first run leaves word for the second.
    'runs/.gdignore': '',
    'main.tscn': `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://moving.gd" id="1"]\n\n[node name="World" type="Node3D"]\nscript = ExtResource("1")\nplace = "${place}"\n`,
    'walk.json': JSON.stringify({
      scene: 'res://main.tscn',
      settle: { cap: 0 },
      lead: { slack: 10 },
      segments: Object.entries(keys).map(([name, of]) => ({ name, speed: 3, keys: of })),
    }),
  })
  const result = await execute(
    'scene walk',
    { path: 'walk.json', resolution: '640x360', render: drawnRender, fps: 10, out: '.tmp/walk' },
    f.ws.root,
  )
  expect(result.error).toBeNull()
  const data = z
    .looseObject({ runs: z.string(), report: z.string(), manifest: z.string() })
    .parse(result.data)
  expect(data.runs).toBe('two runs, aligned')
  const { frames } = z
    .looseObject({ frames: z.array(z.looseObject({ segment: z.string() })) })
    .parse(JSON.parse(readFileSync(data.manifest, 'utf8')))
  const { flags } = z
    .looseObject({
      flags: z.array(z.looseObject({ kind: z.string(), first: z.number(), last: z.number() })),
    })
    .parse(JSON.parse(readFileSync(data.report, 'utf8')))
  const segments: Record<string, Set<string>> = {}
  for (const { kind, first, last } of flags)
    for (const frame of frames.slice(first, last + 1))
      (segments[kind] ??= new Set()).add(frame.segment)
  return segments
}

withDrawing(
  'scene walk flags coplanar faces that fight differently each run, not foliage that sways so',
  async () => {
    const segments = await flaggedSegments('sway', {
      passes: [{ at: [0, 1.7, 0], yaw: 0, pitch: 8, spin: 4 }],
      fault: [
        { at: [faultX, 1.7, 0], yaw: 0 },
        { at: [faultX + 1, 1.7, 0], yaw: 0 },
      ],
    })
    expect(segments['run-flicker']).toEqual(new Set(['fault']))
  },
  240_000,
)

withDrawing(
  'scene walk flags a lamp that flickers while the camera turns, not lit windows crossing the edge',
  async () => {
    const segments = await flaggedSegments('night', {
      passes: [{ at: [0, 1.7, 0], yaw: 0, spin: 6 }],
      fault: [
        { at: [faultX, 1.7, 0], yaw: -20 },
        { at: [faultX, 1.7, 3], yaw: 20 },
      ],
    })
    expect(segments['blink']).toEqual(new Set(['fault']))
  },
  240_000,
)

withDrawing(
  'scene walk flags a crate that pops in ahead, not the parasols the lens passes close by',
  async () => {
    const segments = await flaggedSegments('beach', {
      passes: [{ at: [0, 1.7, 0] }, { at: [0, 1.7, -14] }],
      fault: [{ at: [faultX, 1.7, 0] }, { at: [faultX, 1.7, -4] }],
    })
    expect(segments['blink']).toEqual(new Set(['fault']))
  },
  240_000,
)
