// What scene views and scene walk refuse before they draw, and the video a walk makes without the
// engine.
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { frameSize } from '../../src/scene/capture-file.ts'
import { narrowPath } from '../../src/scene/walk-input.ts'
import { walkVideo } from '../../src/scene/walk-outputs.ts'
import { pathFile } from '../../src/scene/walk-path.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const fixtures = useFixtures()

describe('scene walk video', () => {
  it('says why there is no video when ffmpeg is missing or fails', async () => {
    const f = fixtures({ 'project.godot': 'config_version=5\n' })
    const job = new Job(f.ws, 'fixture', {})
    try {
      const ctx = (env: Record<string, string | undefined>) => ({
        ws: f.ws,
        env,
        signal: new AbortController().signal,
        job,
      })
      const video = { dir: f.ws.root, fps: 10, output: `${f.ws.root}/walk.mp4` }
      expect(await walkVideo(ctx({ PATH: '' }), video)).toContain('not on the PATH')
      expect(await walkVideo(ctx(ownEnv()), video)).toContain('ffmpeg failed')
    } finally {
      job.finish('passed', null)
    }
  })
})

describe('capture inputs', () => {
  const file = pathFile.parse({
    scene: 'res://main.tscn',
    states: [{ name: 'day' }, { name: 'night' }],
    segments: [{ name: 'over', keys: [{ at: [0, 1, 0] }] }],
  })

  it('narrows a path file to the segments and states asked, refusing ones it lacks', () => {
    expect(narrowPath(file, { segment: ['over'], state: ['night'] }).states).toEqual([
      { name: 'night' },
    ])
    expect(() => narrowPath(file, { segment: ['under'], state: [] })).toThrow(/under/u)
  })

  it('refuses a resolution whose sides do not divide as the walk needs', () => {
    expect(frameSize('1280x720', 4)).toEqual([1280, 720])
    expect(() => frameSize('1282x720', 4)).toThrow(/multiple of 4/u)
  })

  it('refuses a capture file that is not JSON or not the schema, and options that conflict', async () => {
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      'broken.json': '{',
      'wrong.json': JSON.stringify({ scene: 'res://main.tscn' }),
      'views.json': JSON.stringify({ scene: 'res://main.tscn', views: [{ name: 'a' }] }),
      'walk.json': JSON.stringify({
        scene: 'res://main.tscn',
        segments: [{ name: 'long', seconds: 900, keys: [{ at: [0, 1, 0] }, { at: [0, 1, -9] }] }],
      }),
    })
    const refusal = async (name: string, input: Record<string, unknown>) =>
      (await execute(name, input, f.ws.root)).error?.message
    expect(await refusal('scene views', { views: 'broken.json' })).toContain('not JSON')
    expect(await refusal('scene views', { views: 'wrong.json' })).toContain('views')
    expect(await refusal('scene views', { views: 'views.json', gpuTime: true })).toContain(
      '--render gpu',
    )
    expect(await refusal('scene walk', { path: 'walk.json', every: 2, strideM: 1 })).toContain(
      'not both',
    )
    expect(await refusal('scene walk', { path: 'walk.json' })).toContain('Lower --fps')
  })
})
