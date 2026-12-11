import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { loadOperations } from '../../src/registry.ts'
import { copyCommand } from '../../src/scenario/copies.ts'
import { runRender } from '../../src/scenario/plan.ts'
import { recordVideo, sheetMoments, videoMarks, videoOutput } from '../../src/scenario/video.ts'
import { rootContext } from '../support/admissions.ts'
import { defined, fixture, isolation, onLinux, scratch } from '../support/fixtures.ts'
import { removeWork, work } from '../support/scenario-work.ts'

await loadOperations()

const cleanup: string[] = []
afterEach(() => {
  for (const dir of cleanup.splice(0)) rmSync(dir, { recursive: true, force: true })
  removeWork()
})

const tools = ['ffmpeg', 'ffprobe', 'magick', 'Xvfb'].every((tool) => Bun.which(tool) !== null)

it('only the recorded copy writes a movie, at the video fps, whatever the recipe steps', () => {
  const plain = { ...work('', {}), render: 'gpu' as const }
  const video = { role: 'host', fps: 30, file: '/run/host.avi' }
  const recorded = { ...plain, stepFps: 60, video }
  const host = copyCommand(recorded, 'godot', 'host')
  const at = host.indexOf('--write-movie')
  expect(host.slice(at, at + 2)).toEqual(['--write-movie', '/run/host.avi'])
  expect(at).toBeLessThan(host.indexOf('-s'))
  expect(host.filter((arg) => arg === '--fixed-fps')).toHaveLength(1)
  expect(host[host.indexOf('--fixed-fps') + 1]).toBe('30')
  const client = copyCommand(recorded, 'godot', 'client')
  expect(client).not.toContain('--write-movie')
  expect(client[client.indexOf('--fixed-fps') + 1]).toBe('60')
  const theirs = { ...plain, video: { ...video, role: 'client', file: '/run/client.avi' } }
  expect(copyCommand(theirs, 'godot', 'host')).not.toContain('--write-movie')
  expect(copyCommand(theirs, 'godot', 'client')).toContain('/run/client.avi')
})

it('a recording draws on the GPU unless the run or its recipe says otherwise', () => {
  const recipe = work('', {}).recipe
  expect(runRender({ video: '.tmp/a.mp4' }, { recipe })).toBe('gpu')
  expect(runRender({ video: '.tmp/a.mp4', render: 'software' }, { recipe })).toBe('software')
})

it('a recording that could not be played as asked is refused before anything runs', async () => {
  const { execute } = await import('../../src/core/operations.ts')
  const { fixture: makeFixture } = await import('../support/fixtures.ts')
  const recipe = { args: [], early: 0, late: null, lateWait: 1, script: 'tests/scenarios/a.gd' }
  const f = makeFixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      solo: { ...recipe, alone: true },
      pair: { ...recipe, alone: false },
    }),
  })
  cleanup.push(f.ws.root)
  const plan = (input: Readonly<Record<string, unknown>>) =>
    execute(
      'scenario run',
      { names: ['pair'], plan: true, video: '.tmp/a.mp4', ...input },
      f.ws.root,
    )
  expect((await plan({ render: 'headless' })).error?.code).toBe('VIDEO_NEEDS_RENDER')
  const clientHeadless = await plan({ render: 'gpu', headlessClients: true, videoCopy: 'client' })
  expect(clientHeadless.error?.code).toBe('VIDEO_NEEDS_RENDER')
  expect((await plan({ names: ['solo'], videoCopy: 'client' })).error?.code).toBe('VIDEO_NO_COPY')
  expect((await plan({ names: ['solo', 'pair'] })).error?.code).toBe('VIDEO_ONE_RUN')
  expect((await plan({ repeat: 2 })).error?.code).toBe('VIDEO_ONE_RUN')
  const avi = await plan({ video: '.tmp/a.avi' })
  expect(avi.error?.code).toBe('INVALID_ARGUMENT')
  expect(avi.error?.message).toContain('.mp4 file path')
  expect((await plan({ video: '.tmp/clips' })).error).toBeNull()
  // A check recording is not held to the check budget: it draws for a human.
  const fine = await plan({})
  expect(fine.error).toBeNull()
  expect(fine.data).toMatchObject([{ name: 'pair', timeout: 480 }])
  expect(
    z.array(z.looseObject({ budget: z.literal(true).optional() })).parse(fine.data)[0]?.budget,
  ).toBeUndefined()
})

it('a --video folder records <scenario>.mp4 in it; an .mp4 path is the file itself', () => {
  const f = fixture()
  cleanup.push(f.ws.root)
  const at = (video: string, scenario: string) =>
    videoOutput({ ws: f.ws }, { video, overwrite: false }, scenario)
  const clips = join(f.ws.root, '.tmp/clips')
  expect(at('.tmp/clips', 'res://tests/a.gd')).toMatch(/\/\.tmp\/clips\/[^/]+\.mp4$/u)
  expect(at('.tmp/clips', 'res://tests/a.gd').startsWith(clips)).toBe(true)
  expect(at('.tmp/clips', 'pair')).not.toBe(at('.tmp/clips', 'solo'))
  expect(at('.tmp/a.mp4', 'pair')).toBe(join(f.ws.root, '.tmp/a.mp4'))
})

it("a driver's marks are read from the recorded copy's log as times in the video", () => {
  const log =
    'args: x\nScenario: mark at frame 45: reload start\nScenario: PASS x\nScenario: mark at frame 90: fire\n'
  expect(videoMarks(log, 30)).toEqual([
    { at: 1.5, label: 'reload start' },
    { at: 3, label: 'fire' },
  ])
})

it('a sheet shows a frame each 1/rate s, labelled with its time, and one at each mark', () => {
  expect(sheetMoments(1.6, 2, [{ at: 0.75, label: 'fire' }])).toEqual([
    { at: 0, label: '0.0 s' },
    { at: 0.5, label: '0.5 s' },
    { at: 0.75, label: '0.75 s fire' },
    { at: 1, label: '1.0 s' },
    { at: 1.5, label: '1.5 s' },
  ])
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

/**
 * A fixture whose stand-in engine writes 2 s of MJPEG AVI where --write-movie says, as Godot does,
 * and marks a moment a second in; GODOT and a software Vulkan driver point at it until `restore`.
 * @returns A fixture whose stand-in engine writes 2 s of MJPEG AVI where.
 */
async function recordingFixture() {
  const { fixture: makeFixture } = await import('../support/fixtures.ts')
  const f = makeFixture({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/recipes.json': '{}',
  })
  cleanup.push(f.ws.root)
  f.write('.tmp/draft.gd', 'extends Node\n')
  f.write('.tmp/lvp.json', '{}')
  const engine = join(f.ws.root, '.tmp/godot')
  writeFileSync(
    engine,
    `#!/bin/sh
echo "args: $*"
movie=; previous=
for arg in "$@"; do [ "$previous" = --write-movie ] && movie=$arg; previous=$arg; done
echo Hosting
if [ -n "$movie" ]; then
  ffmpeg -v error -f lavfi -i testsrc=size=64x48:rate=30 -t 2 -c:v mjpeg "$movie" || exit 9
  echo "Scenario: mark at frame 30: fire"
fi
echo "Scenario: 1 checks, 0 failures"
`,
  )
  chmodSync(engine, 0o755)
  ownEnv()['GODOT'] = engine
  ownEnv()['GODOT_CLI_VULKAN_SOFTWARE'] = join(f.ws.root, '.tmp/lvp.json')
  // Room for every copy's drawn claim on any machine.
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '64'
  const restore = () => {
    delete ownEnv()['GODOT']
    delete ownEnv()['GODOT_CLI_VULKAN_SOFTWARE']
    delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  }
  return { f, restore }
}

/**
 * A video's first stream's codec, by ffprobe.
 * @param path - The path.
 * @returns A video's first stream's codec, by ffprobe.
 */
function codec(path: string): string {
  const probe = ['-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0']
  return Bun.spawnSync(['ffprobe', '-v', 'error', ...probe, path])
    .stdout.toString()
    .trim()
}

const withRecording = onLinux(
  isolation && tools,
  'ffmpeg, ffprobe, ImageMagick and Xvfb in a private network namespace',
)

withRecording(
  "a two-copy run records the host's video as an H.264 mp4 and its sheet, as evidence of the job",
  async () => {
    const { execute } = await import('../../src/core/operations.ts')
    const { copyEvidence } = await import('../../src/extensions/merge/merge-evidence.ts')
    const { textOf } = await import('../support/text-of.ts')
    const { f, restore } = await recordingFixture()
    try {
      const staleSheets = ['.tmp/clip.sheet-1.png', '.tmp/clip.sheet-2.png']
      const otherSheets = ['.tmp/other.sheet-2.png', '.tmp/clip.sheet-preview.png']
      for (const path of [...staleSheets, ...otherSheets]) f.write(path, 'old sheet')
      const result = await execute(
        'scenario run',
        { names: ['.tmp/draft.gd'], video: '.tmp/clip.mp4', render: 'software' },
        f.ws.root,
      )
      expect(result.error).toBeNull()
      const mp4 = join(f.ws.root, '.tmp/clip.mp4')
      const sheet = join(f.ws.root, '.tmp/clip.sheet.png')
      const [run] = z
        .looseObject({
          runs: z.array(z.looseObject({ video: z.record(z.string(), z.unknown()).optional() })),
        })
        .parse(result.data).runs
      expect(run?.video).toMatchObject({ copy: 'host', path: mp4, sheets: [sheet] })
      expect(run?.video).toMatchObject({ marks: [{ at: 1, label: 'fire' }] })
      expect(run?.video?.['duration']).toBeCloseTo(2, 1)
      expect(run?.video?.['size']).toBeGreaterThan(0)
      expect(codec(mp4)).toBe('h264')
      expect(existsSync(sheet)).toBe(true)
      expect(staleSheets.filter((path) => existsSync(join(f.ws.root, path)))).toEqual([])
      expect(otherSheets.map((path) => readFileSync(join(f.ws.root, path), 'utf8'))).toEqual([
        'old sheet',
        'old sheet',
      ])
      const job = join(f.ws.state, 'jobs', defined(result.jobId))
      const folder = join(job, 'scenarios', '_tmp_draft_gd_1')
      expect(readFileSync(join(folder, 'host.log'), 'utf8')).toContain('--write-movie')
      expect(readFileSync(join(folder, 'client.log'), 'utf8')).not.toContain('--write-movie')
      expect(existsSync(join(folder, 'host.avi'))).toBe(false)
      expect(textOf('scenario run', result.data)).toContain(`video (host): ${mp4}`)
      const record = z
        .looseObject({ artifacts: z.array(z.string()) })
        .parse(JSON.parse(readFileSync(join(job, 'job.json'), 'utf8')))
      expect(record.artifacts).toEqual(expect.arrayContaining([mp4, sheet]))
      const copied = copyEvidence(f.ws, {
        worktree: null,
        folder: join(f.ws.mainRoot, '.tmp/evidence/video'),
        items: [mp4, sheet],
      })
      expect(copied.map((item) => existsSync(item.copiedTo))).toEqual([true, true])
    } finally {
      restore()
    }
  },
  60_000,
)
