// The window each command that owns its drawing presents, against the size its scene sees and its
// pictures have, on the real engine. Presenting a full-size window to a virtual display costs more
// than most frames, so the window stays small. The dev shell, where CI's engine-tests job runs,
// gives the engine, Xvfb and ffmpeg; on macOS a run has no window, so only the sizes the scene sees
// and the pictures are checked there.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect } from 'vitest'
import { z } from 'zod'

import { run } from '@benfeather-skills/engine-runtime'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { drawnRender, isolation, onLinux, useFixtures, withDrawing } from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()
const withSway = onLinux(isolation && Bun.which('sway') !== null, 'sway')

const width = 640
const height = 360
const resolution = `${width}x${height}`
const pair = z.tuple([z.number(), z.number()])

// Writes the sizes it sees each frame to the file SIZES names, the last frame's kept. With
// `resizes`, it sets the window's size on its third frame, as a game applying saved settings does.
const watcher = `extends Node3D
@export var resizes := false
var _frames := 0
func _process(_delta: float) -> void:
	_frames += 1
	if resizes and _frames == 3:
		get_window().size = Vector2i(800, 450)
	var window := DisplayServer.window_get_size()
	var file := FileAccess.open("SIZES", FileAccess.WRITE)
	file.store_string(JSON.stringify({
		"presented": [window.x, window.y],
		"root": [get_window().size.x, get_window().size.y],
		"current": get_tree().current_scene == self,
	}))
	file.close()
`
const scene = (properties = '') =>
  `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://watcher.gd" id="1"]\n\n[node name="World" type="Node3D"]\nscript = ExtResource("1")\n${properties}\n[node name="Camera" type="Camera3D" parent="."]\n`

/**
 * A project whose scenes record the sizes they see.
 * @returns Its root, and what the scene last recorded.
 */
function project() {
  const f = fixtures({
    'project.godot': `config_version=5\n\n[display]\n\nwindow/size/viewport_width=${width}\nwindow/size/viewport_height=${height}\n`,
    'main.tscn': scene(),
    'resizes.tscn': scene('resizes = true\n'),
    'views.json': JSON.stringify({
      scene: 'res://main.tscn',
      settle: { cap: 20 },
      views: [{ name: 'only', at: [0, 1, 3], look: [0, 0, 0] }],
    }),
    'walk.json': JSON.stringify({
      scene: 'res://main.tscn',
      segments: [{ name: 'on', seconds: 0.5, keys: [{ at: [0, 2, 2] }, { at: [0, 2, -1] }] }],
    }),
  })
  const sizes = join(f.ws.root, '.tmp-sizes.json')
  writeFileSync(join(f.ws.root, 'watcher.gd'), watcher.replace('SIZES', sizes))
  const seen = () =>
    z
      .object({ presented: pair, root: pair, current: z.boolean() })
      .parse(JSON.parse(readFileSync(sizes, 'utf8')))
  return { root: f.ws.root, seen }
}

/**
 * Fails unless the window presented is small, where the run has a window.
 * @param presented - The window's size, as the display server gives it.
 */
function expectSmall(presented: readonly [number, number]): void {
  if (process.platform === 'darwin') return
  expect(presented[0]).toBeLessThanOrEqual(320)
  expect(presented[1]).toBeLessThanOrEqual(180)
}

/**
 * The size of an image or a video's frames.
 * @param file - The file.
 * @returns Its width and height, as WIDTHxHEIGHT.
 */
async function pictureSize(file: string): Promise<string> {
  const entries = ['-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x']
  const probe = await run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', ...entries, file], {
    cwd: '/',
  })
  return probe.output.trim()
}

/**
 * Shoots a scene of a new project at the resolution, once.
 * @param file - The scene.
 * @param display - The display it asks for, as --display takes it.
 * @returns The sizes the scene saw and the PNG's size.
 * @throws Error with the run's own error, which says why there is nothing to look at.
 */
async function shoot(file: string, display = 'x11') {
  const { root, seen } = project()
  const drawn = { render: drawnRender, display, resolution, settleFrames: 8 }
  const { error } = await execute('scene shot', { ...drawn, scene: file, out: '.tmp/s' }, root)
  if (error !== null) throw new Error(`${error.code}: ${error.message}`)
  return { sizes: seen(), picture: await pictureSize(join(root, '.tmp/s/01-current.png')) }
}

withDrawing(
  'scene shot presents a small window under a scene and a picture of the size asked for',
  async () => {
    const { sizes, picture } = await shoot('main.tscn')
    expect(sizes).toMatchObject({ root: [width, height], current: true })
    expectSmall(sizes.presented)
    expect(picture).toBe(resolution)
  },
  180_000,
)

withSway(
  'scene shot on a Wayland display presents a small window under a picture of the size asked for',
  async () => {
    const { sizes, picture } = await shoot('main.tscn', 'wayland')
    expect(sizes).toMatchObject({ root: [width, height], current: true })
    expectSmall(sizes.presented)
    expect(picture).toBe(resolution)
  },
  180_000,
)

withDrawing(
  'scene shot keeps the window small when the game resizes it, and shoots the size the game set',
  async () => {
    const { sizes, picture } = await shoot('resizes.tscn')
    expect(sizes.root).toEqual([800, 450])
    expectSmall(sizes.presented)
    expect(picture).toBe('800x450')
  },
  180_000,
)

withDrawing(
  'scene movie presents a small window and records the whole picture',
  async () => {
    const { root, seen } = project()
    const asked = { scene: 'main.tscn', seconds: 0.5, fps: 10, resolution, out: '.tmp/m' }
    const result = await execute('scene movie', { ...asked, render: drawnRender }, root)
    expect(result.error).toBeNull()
    expect(seen()).toMatchObject({ root: [width, height], current: true })
    expectSmall(seen().presented)
    expect(await pictureSize(join(root, '.tmp/m/movie.mp4'))).toBe(resolution)
  },
  180_000,
)

withDrawing(
  'a drawn scene trace presents a small window under a scene at the size asked for',
  async () => {
    const { root, seen } = project()
    const asked = { scene: 'main.tscn', channel: ['.:position:x'], frames: 8, resolution }
    const result = await execute('scene trace', { ...asked, render: drawnRender }, root)
    expect(result.error).toBeNull()
    expect(seen()).toMatchObject({ root: [width, height], current: true })
    expectSmall(seen().presented)
  },
  180_000,
)

withDrawing(
  'scene views and scene walk present a small window and save pictures at the size asked for',
  async () => {
    const { root, seen } = project()
    const drawn = { resolution, render: drawnRender }
    const views = await execute(
      'scene views',
      { ...drawn, views: 'views.json', out: '.tmp/v' },
      root,
    )
    expect(views.error).toBeNull()
    expectSmall(seen().presented)
    expect(await pictureSize(join(root, '.tmp/v/only.png'))).toBe(resolution)
    const walked = { path: 'walk.json', fps: 10, repeat: false, out: '.tmp/w' }
    const walk = await execute('scene walk', { ...drawn, ...walked }, root)
    expect(walk.error).toBeNull()
    expectSmall(seen().presented)
    expect(await pictureSize(join(root, '.tmp/w/walk.mp4'))).toBe(resolution)
  },
  240_000,
)
