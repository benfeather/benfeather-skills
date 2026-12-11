// A recording without ffmpeg on the PATH: Godot's AVI is kept at the video's path, said in the report.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { recordVideo } from '../../src/scenario/video.ts'
import { rootContext } from '../support/admissions.ts'
import { fixture, scratch } from '../support/fixtures.ts'

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
})

it("without ffmpeg Godot's AVI is kept at the video's path, and the report says so", async () => {
  const root = join(scratch, `no-ffmpeg-${process.pid}`)
  cleanup.push(root)
  mkdirSync(join(root, 'run'), { recursive: true })
  writeFileSync(join(root, 'run/host.avi'), 'RIFF')
  writeFileSync(join(root, 'run/host.log'), 'Scenario: mark at frame 30: fire\n')
  const f = fixture()
  cleanup.push(f.ws.root)
  const job = new Job(f.ws, 'scenario run', {})
  const ctx = { ...rootContext(f.ws), env: { PATH: join(root, 'run') }, job }
  const video = { role: 'host', fps: 30, file: join(root, 'run/host.avi') }
  const report = await recordVideo(ctx, video, {
    directory: join(root, 'run'),
    output: join(root, 'clip.mp4'),
    rate: 2,
  })
  expect(report).toMatchObject({
    copy: 'host',
    path: join(root, 'clip.avi'),
    size: 4,
    marks: [{ at: 1, label: 'fire' }],
  })
  expect(report.note).toContain('ffmpeg is not on the PATH')
  expect(existsSync(join(root, 'clip.avi'))).toBe(true)
  expect(job.record.artifacts).toEqual([join(root, 'clip.avi')])
})
