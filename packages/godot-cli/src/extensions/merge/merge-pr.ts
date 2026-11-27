// merge's pull request: opened from the PR template, the human's sign-off honoured, then merged
// with a merge commit. All of it through the gh CLI.
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { cleanEnv, ToolError } from 'dev-runtime'
import { z } from 'zod'

import { present } from '../../core/narrow.ts'
import type { Context } from '../../core/operations.ts'
import { prFields, type MergeInput, type MergeReport, type PullRequest } from './merge-target.ts'

/** The label on a PR held for the human's approving review. */
export const signOffLabel = 'ready-for-human'

interface GhOutput {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

function gh(ctx: Context, args: readonly string[]): GhOutput {
  // The dev shell doesn't provide gh; the session's own, signed in as its account, does.
  const bin = Bun.which('gh', { PATH: ctx.env['PATH'] ?? '' })
  if (bin === null)
    throw new ToolError('GH_REQUIRED', 'merge opens a PR with the gh CLI, which is not on PATH.')
  const proc = Bun.spawnSync([bin, ...args], {
    cwd: ctx.ws.root,
    env: cleanEnv(ctx.env),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return {
    exitCode: proc.exitCode,
    stdout: proc.stdout.toString().trim(),
    stderr: proc.stderr.toString().trim(),
  }
}

/** Runs gh in the checkout, returning its output, or failing GH_FAILED with its stderr. */
export function ghOk(ctx: Context, args: readonly string[]): string {
  const out = gh(ctx, args)
  if (out.exitCode !== 0)
    throw new ToolError('GH_FAILED', `gh ${args.slice(0, 2).join(' ')} failed: ${out.stderr}`, {
      args,
      ...out,
    })
  return out.stdout
}

const repoView = z.object({ defaultBranchRef: z.object({ name: z.string() }).nullable() })

/**
 * The repository's default branch, as gh reports it.
 *
 * @throws ToolError GH_FAILED when gh can't read the repository; DEFAULT_BRANCH_UNSET when it names
 *   none (no ref, or an empty name).
 */
export function defaultBranch(ctx: Context): string {
  const view = repoView.parse(JSON.parse(ghOk(ctx, ['repo', 'view', '--json', 'defaultBranchRef'])))
  const name = view.defaultBranchRef?.name ?? ''
  if (name === '')
    throw new ToolError(
      'DEFAULT_BRANCH_UNSET',
      "gh repo view names no default branch for this repository, so merge can't tell whether the branch is it, and never pushes the default branch as a PR's head; nothing pushed. Set the repository's default branch (gh repo edit --default-branch <branch>), or point gh at the right repository (gh repo set-default), then run merge again.",
    )
  return name
}

interface ListedPr {
  readonly number: number
  readonly url: string
  readonly labels: readonly { readonly name: string }[]
  /** Empty without a required review, as on a repository with no branch protection. */
  readonly reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | '' | null
  readonly author: { readonly login: string }
  readonly latestReviews: readonly {
    readonly author: { readonly login: string }
    readonly state: string
  }[]
}

/** Approved: GitHub's review decision says so, or someone other than its author approved it. */
const approved = (pr: ListedPr): boolean =>
  pr.reviewDecision === 'APPROVED' ||
  pr.latestReviews.some((r) => r.state === 'APPROVED' && r.author.login !== pr.author.login)

function openPr(ctx: Context, report: MergeReport): PullRequest | null {
  const listed = JSON.parse(
    ghOk(ctx, [
      'pr',
      'list',
      '--head',
      report.branch,
      '--base',
      report.into,
      '--state',
      'open',
      '--json',
      'number,url,labels,reviewDecision,author,latestReviews',
    ]),
  ) as ListedPr[]
  const found = listed[0]
  if (found === undefined) return null
  return {
    number: found.number,
    url: found.url,
    created: false,
    rewritten: false,
    labels: found.labels.map((l) => l.name),
    approved: approved(found),
  }
}

/** The issue's closing line: Fixes #n for an environment issue, as its fix's commit says. */
function closingLine(ctx: Context, issue: number): string {
  const { labels } = JSON.parse(
    ghOk(ctx, ['issue', 'view', String(issue), '--json', 'labels']),
  ) as { labels: readonly { readonly name: string }[] }
  return `${labels.some((l) => l.name === 'environment') ? 'Fixes' : 'Closes'} #${issue}`
}

const prTemplate = '.github/pull_request_template.md'

/** The field a template label names: Blast Radius is blastRadius. */
const fieldOf = (label: string) =>
  label.toLowerCase().replaceAll(/\s+(\w)/gu, (_, c: string) => c.toUpperCase())

/**
 * The PR template's body, as the main checkout has it: its closing line becomes the issues' closed,
 * then a Part of #n line for each issue referenced, and each placeholder comment the field its
 * label names (a `**Label:**` before it, or else its section's heading), the evidence pinned listed
 * after After, a job cited as failed with what it failed on.
 */
function prBody(ctx: Context, input: MergeInput, report: MergeReport): string {
  const pinned = report.evidence.map(
    (e) =>
      `  - \`${e.item}\` pinned at \`${relative(ctx.ws.mainRoot, e.copiedTo)}\`${e.failed === undefined ? '' : `, **failed**: ${e.failed}`}`,
  )
  const fields = new Map<string, string | undefined>(prFields.map((f) => [f, input[f]]))
  if (pinned.length > 0)
    fields.set('after', [input.after, '- **Pinned evidence:**', ...pinned].join('\n'))
  const fill = (label: string) => {
    const value = fields.get(fieldOf(label))
    if (value === undefined)
      throw new ToolError(
        'PR_TEMPLATE_FIELD',
        `${prTemplate} asks for ${label}, which merge has no field for; nothing opened. Give merge a field ${fieldOf(label)}, or relabel the placeholder.`,
        { label, pushed: report.pushed },
      )
    return value
  }
  let heading = ''
  return readFileSync(join(ctx.ws.root, prTemplate), 'utf8')
    .split('\n')
    .flatMap((line) => {
      if (/^(?:Closes|Fixes) #$/u.test(line))
        return [
          ...input.closes.map((n) => closingLine(ctx, n)),
          ...input.refs.map((n) => `Part of #${n}`),
        ]
      if (line.startsWith('## ')) heading = line.slice(3)
      const labelled = /^(.*\*\*(.+):\*\* )<!--.*-->$/u.exec(line)
      if (labelled !== null) return [labelled[1] + fill(present(labelled[2], 'a label'))]
      return /^<!--.*-->$/u.test(line) ? [fill(heading)] : [line]
    })
    .join('\n')
}

/** The fields opening a PR needs that the input lacks. */
function missingFields(input: MergeInput): string[] {
  const missing: string[] = prFields.filter((f) => (input[f] ?? '') === '')
  if (input.closes.length + input.refs.length === 0) missing.push('closes or refs')
  return missing
}

function requireFields(report: MergeReport, missing: readonly string[], open: PullRequest | null) {
  const why =
    open === null
      ? 'has no open PR, and opening one needs'
      : `gives new PR fields or evidence for its open PR #${open.number}, and rewriting its body needs`
  if (missing.length > 0)
    throw new ToolError(
      'PR_FIELDS_REQUIRED',
      `${report.branch} ${why} ${missing.join(', ')}. ${report.pushed === null ? 'Nothing was merged or pushed' : 'The branch is pushed'}; run merge again with them.`,
      { missing, pushed: report.pushed },
    )
}

/**
 * Refuses, before the gate, the smoke and the push, a run lacking a field the PR's body is written
 * from, when the branch has no open PR to take up, or the run rewrites it (revise).
 */
export function checkPrFields(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
  revise: boolean,
): void {
  const missing = missingFields(input)
  if (missing.length === 0) return
  const open = openPr(ctx, report)
  if (open === null || revise) requireFields(report, missing, open)
}

/**
 * The branch's open PR, its title and body written again from the input when the run revises it, or
 * a new one from the template, labelled when it needs the human.
 */
export function ensurePr(
  ctx: Context,
  input: MergeInput,
  report: MergeReport,
  revise: boolean,
): MergeReport {
  const found = openPr(ctx, report)
  if (found !== null && !revise) return { ...report, pr: found }
  requireFields(report, missingFields(input), found)
  const title = present(input.title, 'a title')
  if (found !== null) {
    const body = prBody(ctx, input, report)
    ghOk(ctx, ['pr', 'edit', String(found.number), '--title', title, '--body', body])
    return { ...report, pr: { ...found, rewritten: true } }
  }
  const signOff = input.humanCheck || input.door === 'one-way'
  const created = ghOk(ctx, [
    'pr',
    'create',
    '--base',
    report.into,
    '--head',
    report.branch,
    '--title',
    title,
    '--body',
    prBody(ctx, input, report),
    ...(signOff ? ['--label', signOffLabel] : []),
  ])
  const url = present(created.split('\n').at(-1), 'the created pull request url')
  const number = Number(/\/pull\/(\d+)\s*$/u.exec(url)?.[1])
  return {
    ...report,
    pr: {
      number,
      url,
      created: true,
      rewritten: false,
      labels: signOff ? [signOffLabel] : [],
      approved: false,
    },
  }
}

/** Whether the PR waits for the human: labelled ready-for-human, without an approving review. */
export function awaitsHuman(pr: PullRequest): boolean {
  return pr.labels.includes(signOffLabel) && !pr.approved
}

/** Merges the PR with a merge commit, only if its head is still the commit pushed. */
export function mergePr(ctx: Context, report: MergeReport): void {
  ghOk(ctx, [
    'pr',
    'merge',
    String(present(report.pr, 'the pull request').number),
    '--merge',
    '--match-head-commit',
    present(report.pushed, 'the pushed commit').commit,
  ])
}
