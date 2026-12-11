import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import {
  movieData,
  movieRecording,
  movieStrip,
  requireAvi,
  stripFilter,
  stripWindow,
} from '../../src/scene/movie.ts'
import { useFixtures } from '../support/fixtures.ts'
import { staged } from '../support/scene-staged.ts'

const fixtures = useFixtures()
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

describe('scene movie', () => {
  it('reads a strip window inside the recording', () => {
    expect(stripWindow('0.5:1', 2)).toEqual([0.5, 1])
    for (const bad of ['1', '1:0.5', '0:3', 'a:b'])
      expect(() => stripWindow(bad, 2)).toThrow(
        expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
      )
  })

  it('tiles every frame of the window, 8 to a row, capped at 240', () => {
    expect(stripFilter([0.5, 1], 20).note).toBe('frames 10-19, 8 per row, 2 rows')
    expect(stripFilter([0, 10], 60).note).toBe('frames 0-239, 8 per row, 30 rows, capped at 240')
  })

  it('records the seconds at fps into the AVI, at least one frame, checking the strip first', () => {
    const asked = { seconds: 2, fps: 30, strip: '0.5:1', resolution: '640x360' }
    const recording = movieRecording(asked, '/job/movie.avi')
    const args = recording.extra.join(' ')
    expect(recording.window).toEqual([0.5, 1])
    for (const pair of ['--write-movie /job/movie.avi', '--fixed-fps 30', '--resolution 640x360'])
      expect(args).toContain(pair)
    expect(args).toContain(`--quit-after ${recording.frames}`)
    expect(movieRecording({ seconds: 1, fps: 30 }, 'a.avi').frames).toBeLessThan(recording.frames)
    expect(movieRecording({ seconds: 0.001, fps: 30 }, 'a.avi')).toMatchObject({
      frames: 1,
      window: undefined,
    })
    expect(() => movieRecording({ ...asked, strip: '0:3' }, 'a.avi')).toThrow(
      expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
    )
  })

  it('fails, naming the log, when the movie writer left no AVI or an empty one', () => {
    const avi = join(fixtures().ws.root, 'movie.avi')
    const run = staged({ ok: true }, { log: '/job/logs/movie.log' })
    const check = () => {
      requireAvi(avi, run)
    }
    const failed = {
      code: 'SCENE_MOVIE_FAILED',
      message: expect.stringContaining('/job/logs/movie.log') as unknown,
    }
    expect(check).toThrow(expect.objectContaining(failed))
    writeFileSync(avi, '')
    expect(check).toThrow(expect.objectContaining(failed))
    writeFileSync(avi, 'RIFF')
    expect(check).not.toThrow()
  })

  it('says so when the run kept no log', () => {
    const avi = join(fixtures().ws.root, 'movie.avi')
    expect(() => {
      requireAvi(avi, staged({ ok: true }, { log: null }))
    }).toThrow(
      expect.objectContaining({ message: expect.stringContaining('Its log: none') as unknown }),
    )
  })

  it('reports the video and the strip when there is one, and fails when the video failed', () => {
    const video = { copy: 'mp4', marks: [] }
    const made = { frames: 60, fps: 30, video, strip: undefined }
    expect(movieData(staged({}), made)).not.toHaveProperty('strip')
    expect(movieData(staged({}), { ...made, strip: 'strip.png' }).strip).toBe('strip.png')
    expect(() => movieData(staged({}), { ...made, video: { ...video, error: 'no mp4' } })).toThrow(
      expect.objectContaining({ code: 'SCENE_MOVIE_FAILED', message: 'no mp4' }),
    )
  })
})

describe('scene movie strip', () => {
  it("draws the strip with ffmpeg, says why there is none without it, and fails on ffmpeg's error", async () => {
    const f = fixtures()
    const job = new Job(f.ws, 'scene movie', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const bin = join(f.ws.root, '.tmp/bin')
    mkdirSync(bin, { recursive: true })
    const ffmpeg = (code: number) => {
      writeFileSync(join(bin, 'ffmpeg'), `#!/bin/sh\necho 'cannot draw' >&2\nexit ${code}\n`)
      chmodSync(join(bin, 'ffmpeg'), 0o755)
    }
    const ctx = { ws: f.ws, env: { PATH: bin }, signal: new AbortController().signal, job }
    const png = join(f.ws.root, '.tmp/strip.png')
    const strip = { avi: 'movie.avi', png, window: [0, 1] as const, fps: 30 }
    expect(await movieStrip(ctx, { ...strip, window: undefined })).toBeUndefined()
    const missing = await movieStrip({ ...ctx, env: { PATH: '' } }, strip)
    expect(missing).toContain('ffmpeg')
    expect(missing).not.toContain(png)
    ffmpeg(0)
    expect(await movieStrip(ctx, strip)).toContain(png)
    expect(job.record.artifacts).toContain(png)
    ffmpeg(1)
    await expect(movieStrip(ctx, strip)).rejects.toMatchObject({
      code: 'SCENE_MOVIE_FAILED',
      message: expect.stringContaining('cannot draw') as unknown,
    })
  })
})
