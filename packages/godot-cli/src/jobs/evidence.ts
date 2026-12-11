// evidence pin: the artifacts of passed jobs kept past job retention.

import { ToolError, type Workspace, listJobs } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { present } from '../core/narrow.ts'
import { define } from '../core/operations.ts'
import { pinPassed } from './job-evidence.ts'

/**
 * This checkout's latest passed verify, and the scenario runs that passed since it began.
 * @param ws - The checkout.
 * @returns This checkout's latest passed verify, and the scenario runs that passed since it began.
 */
export function latestEvidence(ws: Workspace): string[] {
  const jobs = listJobs(ws).filter((job) => job.state === 'passed')
  const gate = jobs.find((job) => job.operation === 'verify')
  if (gate === undefined)
    throw new ToolError(
      'NO_EVIDENCE',
      'No job IDs given and no passed verify here to pin; pass the IDs job list shows.',
    )
  const runs = jobs.filter(
    (job) => job.operation === 'scenario run' && job.startedAt >= gate.startedAt,
  )
  return [gate.id, ...runs.map((job) => job.id)]
}

define({
  name: 'evidence pin',
  description:
    'Copy the artifacts of passed jobs into an evidence folder with a manifest of their digests, after checking none changed. Use it to keep a run’s logs and shots past job retention, for a report or review. With no IDs it pins this checkout’s latest passed verify and the scenario runs that passed since it began. Every job that passed on unchanged sources is pinned; any other (failed, unknown, its sources or artifacts changed) is left out and named, with why, in the error, whose details still give the manifest and the pinned IDs. A changed source is named with the rest. A job whose operation reads no Markdown (a Godot run: test, scenario run, play, the scene captures, check bare-load, or a project operation defined with readsMarkdown: false) is pinned past a .md file edited while it ran; any other changed file refuses it, and any change refuses every other job.',
  schema: z
    .object({
      ids: z
        .array(z.string())
        .default([])
        .describe(
          "The jobs to preserve, by ID; those that passed on unchanged sources are pinned, and the rest named in the error. Default: this checkout's latest passed verify and the scenario runs that passed since it began.",
        ),
    })
    .strict(),
  positional: ['ids'],
  handler: (ctx, input) => {
    const ids = input.ids.length > 0 ? input.ids : latestEvidence(ctx.ws)
    const report = pinPassed(ctx.ws, ids)
    if (report.failed.length === 0) return report
    const left = report.failed.map((f) => `${f.id} (${f.code}: ${f.message})`).join('; ')
    throw new ToolError(
      report.manifest === null
        ? present(report.failed[0], 'a failed check').code
        : 'EVIDENCE_PARTIAL',
      report.manifest === null
        ? `Pinned none of ${ids.length} jobs: ${left}.`
        : `Pinned ${report.pinned.length} of ${ids.length} jobs in ${report.manifest}; not pinned: ${left}.`,
      report,
    )
  },
})
