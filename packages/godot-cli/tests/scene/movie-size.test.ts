// The size of scene movie's video, and what its picture shows of the scene, on the real engine: a
// 4:3 project recorded at 16:9 under each way a project stretches.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect } from 'vitest'
import { z } from 'zod'

import { run } from '@benfeather-skills/engine-runtime'

import { drawnRender, testLimitMs, useFixtures, withDrawing } from '../support/fixtures.ts'
import { execute } from '../support/in-process.ts'

const fixtures = useFixtures()

// The whole view red, but for a 100x100 green square in its top left corner.
const scene = `[gd_scene format=3]

[node name="Main" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0

[node name="Back" type="ColorRect" parent="."]
layout_mode = 1
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0
color = Color(1, 0, 0, 1)

[node name="Square" type="ColorRect" parent="."]
layout_mode = 0
offset_right = 100.0
offset_bottom = 100.0
color = Color(0, 1, 0, 1)
`

/** A part of a picture, in pixels. */
type Box = Readonly<{ x: number; y: number; width: number; height: number }>

/**
 * The part of a frame that `channel` (0 red, 1 green) lights and no other does.
 * @param pixels - The frame's rgb24 bytes.
 * @param width - Its width.
 * @param channel - The channel.
 * @returns The smallest box round those pixels.
 */
function lit(pixels: Uint8Array, width: number, channel: number): Box {
  const xs: number[] = []
  const ys: number[] = []
  for (let at = 0; at < pixels.length; at += 3) {
    const [red = 0, green = 0] = pixels.subarray(at, at + 2)
    if ((channel === 0 ? red : green) < 128 || (channel === 0 ? green : red) >= 128) continue
    xs.push((at / 3) % width)
    ys.push(Math.floor(at / 3 / width))
  }
  const [left, top] = [xs, ys].map((all) => all.reduce((a, b) => Math.min(a, b), Infinity))
  const [right, bottom] = [xs, ys].map((all) => all.reduce((a, b) => Math.max(a, b), -Infinity))
  const [x, y] = [left ?? 0, top ?? 0]
  return { x, y, width: (right ?? 0) - x + 1, height: (bottom ?? 0) - y + 1 }
}

/**
 * Records the scene of a 640x480 project whose settings add `stretch`.
 * @param stretch - The project's stretch settings.
 * @param resolution - The movie's --resolution, if any.
 * @returns The video's size, and where its last frame shows the scene and the square.
 */
async function record(stretch: string, resolution: string | undefined) {
  const { ws } = fixtures({
    'project.godot': `config_version=5\n\n[display]\n\nwindow/size/viewport_width=640\nwindow/size/viewport_height=480\n${stretch}`,
    'main.tscn': scene,
  })
  const asked = { scene: 'main.tscn', seconds: 0.5, fps: 10, resolution, out: '.tmp/m' }
  const result = await execute('scene movie', { ...asked, render: drawnRender }, ws.root)
  expect(result.error).toBeNull()
  const video = join(ws.root, '.tmp/m/movie.mp4')
  const raw = join(ws.root, '.tmp/m/last.rgb')
  const frame = ['-sseof', '-0.1', '-i', video, '-frames:v', '1', '-pix_fmt', 'rgb24']
  await run(['ffmpeg', '-v', 'error', '-y', ...frame, '-f', 'rawvideo', raw], { cwd: ws.root })
  const entries = ['-show_entries', 'stream=width,height', '-of', 'json']
  const probe = await run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', ...entries, video], {
    cwd: ws.root,
  })
  const { streams } = z
    .object({ streams: z.tuple([z.object({ width: z.number(), height: z.number() })]) })
    .parse(JSON.parse(probe.output))
  const pixels = readFileSync(raw)
  const [size] = streams
  return { size, scene: lit(pixels, size.width, 0), square: lit(pixels, size.width, 1) }
}

/**
 * Fails unless `box` is `expected`, give or take the 2 pixels the video's encoding blurs.
 * @param box - The box.
 * @param expected - What it should be.
 */
function expectBox(box: Box, expected: Box): void {
  for (const side of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(box[side] - expected[side]), `${side} of ${JSON.stringify(box)}`).toBeLessThan(
      3,
    )
}

const wide = { x: 0, y: 0, width: 1280, height: 720 }
// 640x480 grown 1.5 times to the video's height, between bars.
const barred = { x: 160, y: 0, width: 960, height: 720 }
const stretched = (mode: string, aspect: string) =>
  `window/stretch/mode="${mode}"\nwindow/stretch/aspect="${aspect}"\n`

withDrawing.each([
  {
    name: 'canvas_items kept at a taller size',
    resolution: '640x720',
    stretch: stretched('canvas_items', 'keep_height'),
    shows: { x: 0, y: 120, width: 640, height: 480 },
    side: 100,
  },
  { name: 'no stretch', stretch: '', shows: wide, side: 100 },
  {
    name: 'canvas_items kept',
    stretch: stretched('canvas_items', 'keep'),
    shows: barred,
    side: 150,
  },
  { name: 'viewport kept', stretch: stretched('viewport', 'keep'), shows: barred, side: 150 },
  { name: 'viewport expanded', stretch: stretched('viewport', 'expand'), shows: wide, side: 150 },
])(
  'scene movie --resolution sizes the video and shows the whole picture undistorted: $name',
  async ({ resolution = '1280x720', stretch, shows, side }) => {
    const movie = await record(stretch, resolution)
    expect(`${movie.size.width}x${movie.size.height}`).toBe(resolution)
    expectBox(movie.scene, shows)
    expectBox(movie.square, { x: shows.x, y: shows.y, width: side, height: side })
  },
  testLimitMs,
)

withDrawing(
  "scene movie without --resolution keeps the project's size",
  async () => {
    const movie = await record(stretched('viewport', 'keep'), undefined)
    expect(movie.size).toEqual({ width: 640, height: 480 })
    expectBox(movie.square, { x: 0, y: 0, width: 100, height: 100 })
  },
  testLimitMs,
)
