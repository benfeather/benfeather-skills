// scene inspect, rig, trace and movie on the real engine, in this process: what each reports of a
// small scene. The dev shell, where CI's engine-tests job runs, gives the engine, Xvfb and ffmpeg.
import { existsSync } from 'node:fs'

import { expect } from 'vitest'
import { z } from 'zod'

import { execute, operations } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import {
  drawnRender,
  useFixtures,
  withGodot,
  withDrawing,
  testLimitMs,
} from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()

// A root that moves 4 px a frame, and a timer whose timeout it connects to.
const mover = `extends Node2D
func _process(_delta: float) -> void:
\tposition.x += 4.0
func _on_timeout() -> void:
\tpass
`
const scene = `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://mover.gd" id="1"]

[node name="Mover" type="Node2D"]
script = ExtResource("1")

[node name="Timer" type="Timer" parent="."]

[connection signal="timeout" from="Timer" to="." method="_on_timeout"]
`

const project = () =>
  fixtures({
    'project.godot': 'config_version=5\n',
    'mover.gd': mover,
    'main.tscn': scene,
    'still.tscn': '[gd_scene format=3]\n\n[node name="Still" type="Node3D"]\n',
  })

/**
 * The text an operation prints for its data.
 * @param name - The name.
 * @param data - The data.
 * @returns The text an operation prints for its data.
 */
const text = (name: string, data: unknown) => operations.get(name)?.text?.(data) ?? ''

withGodot(
  "scene inspect lists a scene's nodes and its connections, or says it has none",
  async () => {
    const f = project()
    const main = await execute('scene inspect', { scene: 'main.tscn' }, f.ws.root)
    expect(main.error).toBeNull()
    expect(main.data).toMatchObject({ nodes: 2, connections: [expect.stringContaining('timeout')] })
    expect(text('scene inspect', main.data)).toContain('connections (1):')
    const still = await execute('scene inspect', { scene: 'still.tscn' }, f.ws.root)
    expect(text('scene inspect', still.data)).not.toContain('connections (')
  },
  testLimitMs,
)

withGodot(
  'scene rig reports a scene with no skeleton, with or without a bone filter',
  async () => {
    const f = project()
    for (const given of [{}, { bone: '*Hand*' }]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      const result = await execute('scene rig', { scene: 'still.tscn', ...given }, f.ws.root)
      expect(result.error).toBeNull()
      expect(result.data).toMatchObject({ scene: 'res://still.tscn' })
    }
  },
  testLimitMs,
)

withGodot(
  "scene trace records a channel's steps each frame, or each physics tick at a fixed rate",
  async () => {
    const f = project()
    const channel = ['.:position:x']
    for (const given of [{}, { physics: true, fixedFps: 30 }]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
      const result = await execute(
        'scene trace',
        { scene: 'main.tscn', channel, frames: 8, ...given },
        f.ws.root,
      )
      expect(result.error).toBeNull()
      expect(text('scene trace', result.data)).toContain('position:x')
    }
  },
  testLimitMs,
)

withDrawing(
  'scene movie records the scene drawn into a video and a strip of its frames',
  async () => {
    const f = project()
    const result = await execute(
      'scene movie',
      { scene: 'main.tscn', seconds: 0.5, fps: 10, strip: '0:0.3', render: drawnRender },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    const data = z
      .looseObject({
        video: z.looseObject({ path: z.string().optional() }),
        strip: z.string().optional(),
      })
      .parse(result.data)
    expect(existsSync(data.video.path ?? '')).toBe(true)
    expect(data.strip).toContain('strip.png')
  },
  testLimitMs,
)

withDrawing(
  'scene shot tiles its shots into a sheet when asked',
  async () => {
    const f = project()
    const result = await execute(
      'scene shot',
      { scene: 'main.tscn', sheet: true, render: drawnRender },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    expect(
      existsSync(z.looseObject({ sheet: z.string().optional() }).parse(result.data).sheet ?? ''),
    ).toBe(true)
  },
  testLimitMs,
)
