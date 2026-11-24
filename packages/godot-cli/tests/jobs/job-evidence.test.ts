// A failed job cited as evidence: pinned only when the caller accepts it, and named by its failures.
import '../../src/registry.ts'
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { git, Job } from 'dev-runtime'
import { expect, it } from 'vitest'

import { failedChecks, pinEvidence } from '../../src/jobs/job-evidence.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

/** A job of an operation with no tally, failed with `message`. */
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

/** A passed job of `operation` while `edit` changes the checkout. */
function passedAcross(
  ws: ReturnType<typeof setup>['ws'],
  operation: string,
  edit: () => void,
): Job {
  const job = new Job(ws, operation, {})
  edit()
  job.finish('passed', null)
  return job
}

it('docs edited while a Godot run ran leave its evidence standing', () => {
  const f = setup({ 'game/a.gd': 'extends Node\n', 'docs/guide.md': '# Guide\n' })
  const job = passedAcross(f.ws, 'scenario run', () => {
    f.write('README.md', '# Fixture\n\nMore.\n')
    f.write('docs/guide.md', '# Guide\n\nA rule.\n')
    f.write('.scratch/map/spec.md', '# Spec\n')
    f.write('tools/notes.txt', 'later\n')
  })
  expect(job.record.sourceChanged).toBe(true)
  expect(pinEvidence(f.ws, [job.record.id])).toEndWith('manifest.json')
})

it('a loadable file changed while a Godot run ran voids its evidence, named', () => {
  const f = setup({ 'game/a.gd': 'extends Node\n', 'game/b.tscn': '[gd_scene format=3]\n' })
  const job = passedAcross(f.ws, 'scenario run', () => {
    f.write('README.md', '# Fixture\n\nMore.\n')
    f.write('game/a.gd', 'extends Node2D\n')
    rmSync(join(f.ws.root, 'game/b.tscn'))
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow(': game/a.gd, game/b.tscn;')
})

it('a commit made while a Godot run ran names the loadable files it changed', () => {
  const f = setup({ 'game/a.gd': 'extends Node\n' })
  const job = passedAcross(f.ws, 'scenario run', () => {
    f.write('game/a.gd', 'extends Node2D\n')
    git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qam', 'Mid-run'])
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('game/a.gd')
})

it('a job other than a Godot run is judged on every file, docs included', () => {
  const f = setup()
  const job = passedAcross(f.ws, 'check docs', () => {
    f.write('README.md', '# Fixture\n\nMore.\n')
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('README.md')
})

it('a refusal names the first ten changed files and counts the rest', () => {
  const f = setup()
  const job = passedAcross(f.ws, 'scenario run', () => {
    for (let i = 0; i < 12; i++) f.write(`game/s${String(i).padStart(2, '0')}.gd`, 'extends Node\n')
  })
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('game/s09.gd and 2 more;')
})

it('a record from before per-file digests is refused without names', () => {
  const f = setup()
  const job = passedAcross(f.ws, 'scenario run', () => {
    f.write('docs/a.md', '# A\n')
  })
  const { fileDigests: _, ...old } = job.record.provenance as Record<string, unknown>
  job.record.provenance = old
  job.finish('passed', null)
  expect(() => pinEvidence(f.ws, [job.record.id])).toThrow('while it ran; verify')
})
