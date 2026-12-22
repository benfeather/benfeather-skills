// The sheets and the video a walk makes of its frames, without the engine.
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { walkPictures } from '../../src/scene/walk-outputs.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixtures = useFixtures()

// Stands in for ffmpeg and for a slower ImageMagick: writes the file its last argument names,
// less ImageMagick's format prefix.
const writer = (seconds: number) =>
  `#!/bin/sh\nfor last; do :; done\nsleep ${seconds}\necho made > "\${last#PNG24:}"\n`

describe('scene walk pictures', () => {
  const nothing = { frames: [], sampled: [], states: [], flags: [], kept: '' }

  it('lists the video after the sheets, though it is done first', async () => {
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      'frames/00000.jpg': 'a frame',
      'bin/ffmpeg': writer(0),
      'bin/magick': writer(0.1),
    })
    for (const name of ['ffmpeg', 'magick']) chmodSync(join(f.ws.root, 'bin', name), 0o755)
    const job = new Job(f.ws, 'fixture', {})
    try {
      const env = { ...ownEnv(), PATH: `${join(f.ws.root, 'bin')}:${ownEnv()['PATH'] ?? ''}` }
      const ctx = { ws: f.ws, env, signal: new AbortController().signal, job }
      const frame = { index: 0, time: 0, state: 0, segment: 'over', cut: true, still: false }
      const pose = { at: [0, 1, 0] as const, yaw: 0, pitch: 0 }
      const out = f.ws.root
      const made = await walkPictures(
        ctx,
        {
          frames: [{ ...frame, ...pose }],
          sampled: [0],
          states: ['day'],
          flags: [],
          kept: join(out, 'frames'),
          out,
        },
        { dir: join(out, 'frames'), fps: 10, output: join(out, 'walk.mp4') },
      )
      expect(made.video).toBe(join(out, 'walk.mp4'))
      expect(job.record.artifacts).toEqual([...made.sheets, made.video])
    } finally {
      job.finish('passed', null)
    }
  })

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
      const videoOf = async (env: Record<string, string | undefined>) =>
        (await walkPictures(ctx(env), { ...nothing, out: f.ws.root }, video)).video
      expect(await videoOf({ PATH: '' })).toContain('not on the PATH')
      expect(await videoOf(ownEnv())).toContain('ffmpeg failed')
      expect(job.record.artifacts).toEqual([])
    } finally {
      job.finish('passed', null)
    }
  })
})
