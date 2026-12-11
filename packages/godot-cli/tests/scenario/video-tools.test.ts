// What a recording reports when ffmpeg fails, a copy wrote no video, or its moments fill pages.
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import type { Context } from '../../src/core/operations.ts'
import { recordVideo, runVideo } from '../../src/scenario/video.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

const tools = {
  // FFMPEG picks a failure; a frame numbered 0000 is never drawn, as a seek past the end draws none.
  ffmpeg: `for last; do :; done
case "$FFMPEG" in
  loud) printf 'one\\ntwo\\nthree\\nbad input\\n'; exit 1 ;;
  silent) exit 1 ;;
esac
case "$last" in */0000.png) exit 1 ;; esac
: > "$last"`,
  ffprobe: 'echo "$DURATION"',
  magick: 'for last; do :; done\n: > "${last#PNG24:}"',
}

/**
 * A checkout with stand-in ffmpeg, ffprobe and magick on a PATH of their own, and a run folder
 * holding the host's AVI and log.
 *
 * @param env - What the stand-ins read: FFMPEG, DURATION.
 * @returns The context to record in, and the run's folder and AVI.
 */
function recording(env: Readonly<Record<string, string>>) {
  const f = setup({ 'project.godot': '[application]\n' })
  const bin = join(f.ws.root, '.tmp/bin')
  mkdirSync(bin, { recursive: true })
  for (const [name, script] of Object.entries(tools)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const directory = join(f.ws.root, '.tmp/run')
  mkdirSync(directory, { recursive: true })
  const file = join(directory, 'host.avi')
  writeFileSync(file, 'RIFF')
  const job = new Job(f.ws, 'scenario run', {})
  const ctx: Context = {
    ws: f.ws,
    env: { PATH: bin, CONTACT_SHEET_FONT: 'mono.ttf', ...env },
    signal: new AbortController().signal,
    job,
  }
  return { ctx, directory, file, output: join(f.ws.root, '.tmp/clip.mp4') }
}

it("ffmpeg's failure is the recording's error: its last lines, or its exit when it said nothing", async () => {
  const loud = recording({ FFMPEG: 'loud' })
  const video = { role: 'host', fps: 30, file: loud.file }
  const said = await recordVideo(loud.ctx, video, { ...loud, rate: 2 })
  expect(said.error).toMatch(/could not encode .*host\.avi, kept: two three bad input$/u)
  const silent = recording({ FFMPEG: 'silent' })
  const quiet = await recordVideo(
    silent.ctx,
    { ...video, file: silent.file },
    { ...silent, rate: 2 },
  )
  expect(quiet.error).toMatch(/kept: exit 1$/u)
})

it('a video past one sheet pages its sheets, leaving out each moment ffmpeg drew no frame for', async () => {
  const { ctx, directory, file, output } = recording({ DURATION: '13' })
  const report = await recordVideo(
    ctx,
    { role: 'host', fps: 30, file },
    { directory, output, rate: 2 },
  )
  expect(report).toMatchObject({ path: output, duration: 13, marks: [] })
  expect(report.sheets).toEqual([
    join(ctx.ws.root, '.tmp/clip.sheet-1.png'),
    join(ctx.ws.root, '.tmp/clip.sheet-2.png'),
  ])
  expect(existsSync(file)).toBe(false)
})

it('a length ffprobe cannot read is 0 s, with no sheet', async () => {
  const { ctx, directory, file, output } = recording({ DURATION: 'N/A' })
  const report = await recordVideo(
    ctx,
    { role: 'host', fps: 30, file },
    { directory, output, rate: 2 },
  )
  expect(report).toMatchObject({ duration: 0, sheets: [] })
})

it('a run whose copy wrote no video fails, saying so', async () => {
  const { ctx, directory } = recording({})
  const video = { role: 'client', fps: 30, file: join(directory, 'client.avi') }
  const work = { video, directory, scenario: 'hive' }
  const recorded = await runVideo(ctx, { video: '.tmp/clip.mp4' }, work)
  expect(recorded).toMatchObject({ ok: false, video: { copy: 'client', marks: [] } })
  expect(recorded.video?.error).toContain('the client wrote no video')
  expect(await runVideo(ctx, {}, work)).toEqual({})
})
