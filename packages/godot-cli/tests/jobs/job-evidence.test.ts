// A failed job cited as evidence: pinned only when the caller accepts it, and named by its failures.
import { rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { define, execute, z } from '../../src/core/operations.ts'
import { failedChecks, pinEvidence } from '../../src/jobs/job-evidence.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

/**
 * A job of an operation with no tally, failed with `message`.
 * @param ws - The checkout.
 * @param message - The message.
 * @returns A job of an operation with no tally, failed with `message`.
 */
function failedJob(ws: ReturnType<typeof setup>['ws'], message: string): Job {
  const job = new Job(ws, 'fixture untallied', {})
  job.finish('failed', {
    version: 1,
    ok: false,
    operation: 'fixture untallied',
    jobId: job.record.id,
    data: null,
    error: { code: 'FIXTURE_FAILED', message, details: null, retryable: false },
  })
  return job
}

it('a failed job is pinned only when the caller accepts its failures', () => {
  const f = setup()
  const job = failedJob(f.ws, 'the door stuck')
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('failed')
  expect(pinEvidence(f.ws, [job.record.id], { acceptFailed: true })).toEndWith('manifest.json')
})

it("a failed job without a tally is named by its error's code and first line", () => {
  const f = setup()
  const checks = failedChecks(failedJob(f.ws, 'the door stuck\nat frame 12').record)
  expect(checks).toContain('FIXTURE_FAILED')
  expect(checks).toContain('the door stuck')
  expect(checks).not.toContain('frame 12')
})

/**
 * A passed job of `operation`, reading Markdown unless `readsMarkdown` is false, across `edit`.
 * @param ws - The checkout.
 * @param options - Its options.
 * @param edit - The edit.
 * @returns A passed job of `operation`, reading Markdown unless `readsMarkdown` is false, across
 *   `edit`.
 */
function passedAcross(
  ws: ReturnType<typeof setup>['ws'],
  options: Readonly<{ operation?: string; readsMarkdown?: boolean }>,
  edit: () => void,
): Job {
  const job = new Job(ws, options.operation ?? 'scenario run', {}, options)
  edit()
  job.finish('passed', null)
  return job
}

const noMarkdown = { readsMarkdown: false }

it('docs edited while a job that reads no Markdown ran leave its evidence standing', () => {
  const f = setup({ 'game/a.gd': 'extends Node\n', 'docs/guide.md': '# Guide\n' })
  const job = passedAcross(f.ws, noMarkdown, () => {
    f.write('README.md', '# Fixture\n\nMore.\n')
    f.write('docs/guide.md', '# Guide\n\nA rule.\n')
    f.write('.scratch/map/spec.md', '# Spec\n')
  })
  expect(job.record.sourceChanged).toBe(true)
  expect(pinEvidence(f.ws, [job.record.id])).toEndWith('manifest.json')
})

it('any other file changed while a job that reads no Markdown ran voids its evidence, named', () => {
  const f = setup({ 'game/a.gd': 'extends Node\n', 'game/b.tscn': '[gd_scene format=3]\n' })
  const job = passedAcross(f.ws, noMarkdown, () => {
    f.write('README.md', '# Fixture\n\nMore.\n')
    f.write('prototype.gd', 'extends SceneTree\n')
    f.write('docs/runs.jsonl', '{}\n')
    rmSync(join(f.ws.root, 'game/b.tscn'))
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow(
    ': docs/runs.jsonl, game/b.tscn, prototype.gd;',
  )
})

it('an untracked link into an ignored folder voids a job that reads no Markdown when its target changes (#272)', () => {
  const f = setup({ '.gitignore': 'vendor/\n' })
  f.write('vendor/target.gd', 'extends Node\n')
  symlinkSync('vendor/target.gd', join(f.ws.root, 'game-link.gd'))
  const job = passedAcross(f.ws, noMarkdown, () => {
    f.write('README.md', '# Fixture\n\nMore.\n')
    f.write('vendor/target.gd', 'extends Node2D\n')
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow(': game-link.gd;')
})

it('a commit made while a job ran names the files it changed', () => {
  const f = setup({ 'game/a.gd': 'extends Node\n' })
  const job = passedAcross(f.ws, noMarkdown, () => {
    f.write('game/a.gd', 'extends Node2D\n')
    git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Mid-run'])
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('game/a.gd')
})

it('a job that may read Markdown is refused for a doc edited while it ran', () => {
  const f = setup()
  const job = passedAcross(f.ws, { operation: 'check links' }, () => {
    f.write('README.md', '# Fixture\n\nMore.\n')
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('README.md')
})

it('a refusal names the first ten changed files and counts the rest', () => {
  const f = setup()
  const job = passedAcross(f.ws, noMarkdown, () => {
    for (let i = 0; i < 12; i++) f.write(`game/s${String(i).padStart(2, '0')}.gd`, 'extends Node\n')
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('game/s09.gd and 2 more;')
})

it('a record from before per-file digests is refused without names', () => {
  const f = setup()
  const job = passedAcross(f.ws, noMarkdown, () => {
    f.write('docs/a.md', '# A\n')
  })
  job.record.provenance = { head: null, dirty: true, contentHash: 'old', changedFiles: [] }
  job.finish('passed', null)
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('while it ran; verify')
})

it("a project operation's readsMarkdown reaches its job's evidence", async () => {
  const f = setup()
  for (const [name, readsMarkdown] of [
    ['fixture sweep', false],
    ['fixture notes', true],
  ] as const)
    define({
      name,
      description: 'Edit a doc as it runs',
      schema: z.object({}).strict(),
      job: true,
      readsMarkdown,
      handler: () => {
        f.write('README.md', `# ${name}\n`)
      },
    })
  const sweep = await execute('fixture sweep', {}, f.ws.root)
  expect(pinEvidence(f.ws, [String(sweep.jobId)])).toEndWith('manifest.json')
  const notes = await execute('fixture notes', {}, f.ws.root)
  expect(() => pinEvidence(f.ws, [String(notes.jobId)])).toThrow('README.md')
})
