// The settle on the real engine, drawn: auto-exposure still catching up after the light changes is
// waited out, while a still view ends at once and one with real motion ends at the cap.
import { readFileSync } from 'node:fs'

import { expect } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined, drawnRender, useFixtures, withDrawing } from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()

// A floor and a row of boxes in the sun, seen through auto-exposure; the hook sets the sun's
// energy, how fast the exposure follows it, and whether the boxes bob.
const world = `extends Node3D
var sun := DirectionalLight3D.new()
var exposure := CameraAttributesPractical.new()
var bobbing := false
var clock := 0.0
var boxes: Array[MeshInstance3D] = []
func _ready() -> void:
\tvar env := WorldEnvironment.new()
\tenv.environment = Environment.new()
\tenv.environment.background_mode = Environment.BG_COLOR
\tenv.environment.background_color = Color(0.3, 0.4, 0.6)
\tenv.environment.tonemap_mode = Environment.TONE_MAPPER_FILMIC
\texposure.auto_exposure_enabled = true
\tenv.camera_attributes = exposure
\tadd_child(env)
\tsun.rotation_degrees = Vector3(-50, 30, 0)
\tadd_child(sun)
\t_box(Vector3(0, -0.5, 0), Vector3(60, 1, 60))
\tfor i: int in 12:
\t\tboxes.append(_box(Vector3(i * 2 - 11, 1, -6), Vector3(1.6, 2, 1.6)))
func _process(delta: float) -> void:
\tif bobbing:
\t\tclock += delta
\t\tfor i: int in boxes.size():
\t\t\tboxes[i].position.y = 1.0 + 1.5 * sin(clock * 5.0 + i * 0.7)
func _box(at: Vector3, size: Vector3) -> MeshInstance3D:
\tvar mesh := MeshInstance3D.new()
\tvar box := BoxMesh.new()
\tbox.size = size
\tmesh.mesh = box
\tmesh.position = at
\tadd_child(mesh)
\treturn mesh
`
const hook = `extends RefCounted
var world: Node3D
func setup(scene: Node) -> void:
\tworld = scene
func apply_view(view: Dictionary, _camera: Camera3D) -> void:
\tworld.sun.light_energy = float(view.sun)
\tworld.exposure.auto_exposure_speed = float(view.speed)
\tworld.bobbing = bool(view.get("bobbing", false))
`

const camera = { at: [0, 3, 6], look: [0, 1, -6] }
const CAP = 100
const LEAD = 10

withDrawing(
  'scene views waits out a slow exposure drift, ends a still view at once, and stops a moving one at the cap',
  async () => {
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      'world.gd': world,
      'hook.gd': hook,
      'main.tscn':
        '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://world.gd" id="1"]\n\n[node name="World" type="Node3D"]\nscript = ExtResource("1")\n',
      'views.json': JSON.stringify({
        scene: 'res://main.tscn',
        setup: 'res://hook.gd',
        settle: { cap: CAP },
        lead: { each: LEAD },
        views: [
          // The first frame's exposure starts converged, so this is what `drift` must come to.
          { name: 'target', ...camera, sun: 1.2, speed: 0.6 },
          { name: 'away', ...camera, sun: 1, speed: 20 },
          { name: 'still', ...camera, sun: 1, speed: 20 },
          { name: 'drift', ...camera, sun: 1.2, speed: 0.6 },
          { name: 'moving', ...camera, sun: 1.2, speed: 0.6, bobbing: true },
        ],
      }),
    })
    const result = await execute(
      'scene views',
      { views: 'views.json', resolution: '480x270', render: drawnRender, out: '.tmp/drift' },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    const { manifest } = z.looseObject({ manifest: z.string() }).parse(result.data)
    const { shots } = z
      .looseObject({
        shots: z.array(
          z.looseObject({
            name: z.string(),
            mean: z.number(),
            settle: z.looseObject({ frames: z.number(), steady: z.boolean() }),
          }),
        ),
      })
      .parse(JSON.parse(readFileSync(manifest, 'utf8')))
    const shot = (name: string) => defined(shots.find((each) => each.name === name))
    expect(shot('drift').settle.steady).toBe(true)
    expect(Math.abs(shot('drift').mean - shot('target').mean)).toBeLessThan(1)
    expect(shot('still').settle.steady).toBe(true)
    expect(shot('still').settle.frames).toBeLessThan(CAP / 2)
    expect(shot('moving').settle).toMatchObject({ frames: LEAD + CAP, steady: false })
  },
  240_000,
)
