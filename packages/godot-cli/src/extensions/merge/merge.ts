import { z } from 'zod'

import { ToolError, workspace } from '../../core/context.ts'
import { define, type Context } from '../../core/operations.ts'
import { editorStop } from '../../operations/editor-operations.ts'
import { forget, gatherEvidence, givesNew, keep, recallInput } from './merge-fields.ts'
import { awaitsHuman, checkPrFields, ensurePr, mergePr, signOffLabel } from './merge-pr.ts'
import { pullMerged } from './merge-refresh.ts'
import { pruneLanded, removeMerged } from './merge-remove.ts'
import { assertCommitted, fetchLanded, pushBranch, updateBranch } from './merge-steps.ts'
import {
  mergeTarget,
  type MergeInput,
  type MergeTarget,
  type MergeRefresh,
  type MergeReport,
} from './merge-target.ts'

/** The report a run starts with: its evidence copied, all of it before the merge. */
function firstReport(ctx: Context, target: MergeTarget, input: MergeInput): MergeReport {
  return {
    state: null,
    branch: input.branch,
    into: target.into,
    remote: target.remote,
    worktree: target.worktree,
    // The evidence goes first, while the worktree still holds it.
    evidence: gatherEvidence(ctx.ws, target.worktree, input),
    update: null,
    scenarios: null,
    pushed: null,
    pr: null,
    pulled: null,
    refresh: null,
    removed: null,
    adoptedJobs: [],
    next: null,
  }
}

async function mergeBranch(ctx: Context, given: MergeInput): Promise<MergeReport> {
  const target = mergeTarget(ctx.ws, given.branch)
  // The pull at the end fast-forwards the main checkout, so it must hold no work of its own.
  assertCommitted(ctx.ws.root, 'The main checkout')
  // A run that stopped before the PR opened (a conflict, a failed check) kept its fields for this.
  const input = recallInput(target.worktree, given)
  // Kept before the evidence is checked, so a rerun without an item it refuses needs no field again.
  keep(target.worktree, input)
  let report = firstReport(ctx, target, input)
  keep(report.worktree, input, report.evidence)
  // A branch already in the remote's copy (its PR merged by an earlier run) just pulls and cleans up.
  const landed = await fetchLanded(ctx, report)
  if (landed === null) {
    // New fields or evidence for an open PR, such as a second sign-off round's, rewrite its body.
    const revise = givesNew(given)
    checkPrFields(ctx, input, report, revise)
    const pushed = await pushBranch(ctx, await updateBranch(ctx, input, report))
    report = ensurePr(ctx, input, pushed, revise)
  } else report = landed
  if (report.pr !== null) {
    if (awaitsHuman(report.pr))
      return {
        ...report,
        state: 'awaiting-human',
        next: `${report.pr.url} waits for the human's approving review (it is labelled ${signOffLabel}). Run merge ${report.branch} again once they approve it or remove the label: it merges then.`,
      }
    mergePr(ctx, report)
  }
  // The branch has landed: a later run starts afresh.
  forget(report.worktree)
  report = await pullMerged(ctx, input, report)
  if (!input.keep) {
    // A worktree's own editor and its display would outlive the checkout they have open.
    if (report.worktree !== null && report.worktree !== '')
      await editorStop({ ...ctx, ws: workspace(report.worktree) }, { grace: 10, main: false })
    report = removeMerged(ctx, report)
  }
  return { ...pruneLanded(ctx, report), state: 'merged' }
}

const short = (sha: string | undefined) => sha?.slice(0, 9) ?? '?'

/** How master came into the branch, then the scenarios it played and why. */
function updateLine(r: MergeReport): string {
  return r.scenarios === null ? mergedLine(r) : `${mergedLine(r)}\n${scenariosLine(r.scenarios)}`
}

function mergedLine(r: MergeReport): string {
  const u = r.update
  if (u === null) throw new ToolError('INTERNAL_ERROR', 'The merge has no update to report.')
  if (u.state === 'already landed')
    return `${r.branch} (${short(u.to)}) is already in ${r.remote}/${r.into}; pulling and cleaning up.`
  if (u.state === 'up to date')
    return `${r.branch} (${short(u.to)}) already holds ${r.remote}/${r.into}.`
  return `Merged ${r.remote}/${r.into} into ${r.branch} through the gate: ${short(u.from)}..${short(u.to)}.`
}

function refreshLine(refresh: MergeRefresh): string {
  if (!('failed' in refresh) || refresh.failed === '') return `Refresh: ${JSON.stringify(refresh)}`
  const failure =
    typeof refresh.failed === 'string'
      ? refresh.failed
      : `${refresh.failed.code}: ${refresh.failed.message}`
  return `Refresh FAILED: ${failure}. Run godot-dev editor refresh (or import) before trusting the editor's copy.`
}

function removedLine(r: MergeReport, removed: NonNullable<MergeReport['removed']>): string {
  const worktree =
    removed.worktree !== null && removed.worktree !== '' ? `${removed.worktree} and ` : ''
  const jobs =
    r.adoptedJobs.length > 0
      ? `, keeping its ${r.adoptedJobs.length} jobs in .tmp/godot-dev/jobs/`
      : ''
  return `Removed ${worktree}branch ${removed.branch}${jobs}.`
}

function prunedLines({ pruned }: MergeReport): string[] {
  if (!pruned) return []
  const { jobs, evidence } = pruned
  return [
    `Pruned ${jobs.removed.length} old jobs (${jobs.freedGB} GB) and ${evidence.removed.length} evidence copies (${evidence.freedGB} GB); the job store keeps ${jobs.kept} (${jobs.keptGB} GB).`,
  ]
}

function scenariosLine(choice: NonNullable<MergeReport['scenarios']>): string {
  const played =
    choice.scenarios.length === 0
      ? 'Played no scenarios'
      : `Played ${choice.suite ?? 'scenarios'} (${choice.scenarios.join(', ')})`
  return `${played}: ${choice.reason}`
}

function prLine(r: MergeReport): string {
  const pr = r.pr
  if (pr === null) throw new ToolError('INTERNAL_ERROR', 'The merge has no pull request to report.')
  const rewrote = pr.rewritten
    ? "; rewrote its title and body from this run's fields and evidence, with those kept from the runs before"
    : ''
  return `${pr.created ? 'Opened' : 'Found'} PR #${pr.number} ${pr.url}${rewrote}.`
}

function mergeText(data: unknown): string {
  const r = data as MergeReport
  const lines = r.evidence.map((e) => `Copied ${e.item} to ${e.copiedTo}.`)
  if (r.update !== null) lines.push(updateLine(r))
  if (r.pushed !== null)
    lines.push(`Pushed ${r.pushed.branch} (${short(r.pushed.commit)}) to ${r.pushed.remote}.`)
  if (r.pr !== null) lines.push(prLine(r))
  if (r.state === 'merged' && r.pr !== null)
    lines.push(`Merged PR #${r.pr.number} with a merge commit.`)
  if (r.pulled !== null)
    lines.push(`Pulled ${r.into}: ${short(r.pulled.from)}..${short(r.pulled.to)}.`)
  if (r.refresh !== null) lines.push(refreshLine(r.refresh))
  if (r.removed !== null) lines.push(removedLine(r, r.removed))
  lines.push(...prunedLines(r))
  if (r.state !== null) lines.push(`State: ${r.state}.`)
  if (r.next !== null && r.next !== '') lines.push(`Next: ${r.next}`)
  return lines.join('\n')
}

const text = (description: string) => z.string().min(1).optional().describe(description)

define({
  name: 'merge',
  description: `Land a finished branch on the main checkout's current branch as a GitHub pull request, from the main checkout: the coordinator's way to land a sub-agent's work. In order: copy its evidence; merge the remote's copy of the current branch into the branch in its worktree, committing through the gate there, or, on a branch that holds it already, run the gate there (godot-dev verify), pushed or not; after either, when its profile has a smoke suite, play there the scenarios its diff against the branch it lands on calls for, the only Godot test or scenario a branch must pass to land: the whole smoke suite when a changed path matches the profile's scenarios.smokeWhen globs (what affected-scenario discovery can't see through: the main scene, autoloads, networking and spawning, the scenarios, the tools) or every check scenario loads one, or --smoke is given; else the checks scenario affected names for the diff, never a sweep (a recipe marked sweep plays only by name); none when it names none (a docs-only branch) (the gate and each scenario return the pass an earlier run gave on that exact tree, so a branch behind master, whose merge makes a new tree, checks again); the result's scenarios field, and its text, name the choice and its reason; push the branch; open a PR whose body fills the main checkout's .github/pull_request_template.md (its closing line with the issues' (closes, then refs as Part of #n: a ticket's chunk lands with refs: [<ticket>] and its last chunk closes it), each placeholder comment with the field its **Label:** or section heading names, Blast Radius being blastRadius, PR_TEMPLATE_FIELD naming one merge lacks; the evidence pinned is listed under After by path, never as images); merge it with a merge commit (gh pr merge --merge), only if its head is the commit pushed; pull, refresh the open editor (restarting it when the rescan leaves classes the branch deleted) or import; and remove the worktree, the branch and its remote copy, copying the worktree's jobs into this checkout's by id first, so job inspect and job wait still find the job IDs its issue cites. A PR needing the human's sign-off (humanCheck, or door one-way) is labelled ${signOffLabel} and stops in state awaiting-human, not an error; a rerun merges it once someone other than the PR's author approves it (an APPROVED review; reviewDecision stays empty without branch protection) or removes the label. Until the branch lands, its worktree keeps each run's PR fields, closes, refs, humanCheck, as and evidence, so a rerun, after a stop (a refused evidence item, a conflict, a failed gate or smoke) or on an open PR, needs none of them again, and one given again replaces the kept one (evidence adds to it). A rerun that finds the PR open leaves it as it is when it gives no PR field, closes, refs or evidence; given any, as for a second sign-off round, it rewrites the PR's title and body from the template with them and the kept rest, and pr.rewritten and its text say so (labels stay as they are). A run lacking a PR field fails PR_FIELDS_REQUIRED (details.missing names them) before the gate, the smoke and the push, when no PR is open or it would rewrite the open one. Returns state merged or awaiting-human. A worktree setup hasn't readied (LFS files still pointers, or no import cache) fails SETUP_REQUIRED before anything merges: run godot-dev setup there. Other errors carry details.state: conflicted (MERGE_CONFLICT: resolve and git add the named files in the worktree, run it again), gate-failed (MERGE_COMMIT_FAILED, or GATE_FAILED on a branch holding master already: fix and commit in the worktree, run it again), smoke-failed (SMOKE_FAILED, its message naming the scenarios and why: fix and commit in the worktree, run it again; a flaky scenario is a bug: fix its cause, or raise it as an issue when the fix isn't trivial). Every evidence item is checked before anything merges (EVIDENCE_REJECTED names each). Uses gh as the session's account.`,
  schema: z
    .object({
      branch: z
        .string()
        .min(1)
        .describe("The branch to land, usually a sub-agent's worktree branch."),
      evidence: z
        .array(z.string())
        .default([])
        .describe(
          "Paths in the branch's worktree (such as .tmp/shots, or .agents/worktrees/x/.tmp/godot-dev/evidence/ID from the main checkout) or under the main checkout's .tmp (relative or absolute), or job ids from its jobs, copied or pinned into .tmp/evidence/<as>/ before anything else (one already there, as an earlier run left it, stays) and listed in the PR's Evidence; on the command line, the words after the branch, or --evidence once an item; default none.",
        ),
      as: z
        .string()
        .optional()
        .describe(
          'The evidence folder name, such as an issue number; default the branch with / made -.',
        ),
      closes: z
        .array(z.coerce.number().int().positive())
        .default([])
        .describe(
          'Issue numbers the PR closes, such as 261 (on the command line, --closes 261, the flag once a number); the PR body gets a line each: Fixes #n for an issue labelled environment, else Closes #n. Opening the PR needs closes or refs, at least one.',
        ),
      refs: z
        .array(z.coerce.number().int().positive())
        .default([])
        .describe(
          'Issue numbers the PR is part of without closing, such as 261 (on the command line, --refs 261, the flag once a number); the PR body gets a Part of #n line each, after the closing lines. A chunk of a ticket lands with refs: [<ticket>], and the ticket closes (closes: [<ticket>]) with its last chunk. Opening the PR needs closes or refs, at least one.',
        ),
      title: text('The PR title, such as the ticket title; needed to open the PR.'),
      summary: text(
        "The PR's Summary in Markdown: the smallest view that makes the key point (pseudocode, a call tree, a file tree or a diff sketch); needed to open the PR.",
      ),
      before: text(
        'Evidence before the change: the failing test, output or verdict; needed to open the PR.',
      ),
      after: text(
        'Evidence after it: the gate verdict and job id, and any test, scenario or shot run on demand; needed to open the PR.',
      ),
      playtest: text(
        "The PR's Playtest: how the human reaches the change in play (the run, such as --dev or a lobby of two copies, any debug commands) and what to look and feel for; 'No player-facing change.' when there is none; needed to open the PR.",
      ),
      door: z
        .enum(['one-way', 'two-way'])
        .optional()
        .describe(
          `Merge Danger's door: two-way if the merge is cheap to walk back, one-way if not (a one-way door needs the human's sign-off: label ${signOffLabel}); needed to open the PR.`,
        ),
      blastRadius: text(
        "Merge Danger's Blast Radius, in one word (tools, docs, networking...); needed to open the PR.",
      ),
      humanCheck: z
        .boolean()
        .default(false)
        .describe(
          `The ticket has a human check (a look or feel call): label the PR ${signOffLabel} so it waits for the human's approval; default false.`,
        ),
      noRefresh: z
        .boolean()
        .default(false)
        .describe(
          "Leave the editor alone after the pull, for a session that makes the refresh calls with its own Godot MCP tools (the result's next names them); default refreshes through the bridge.",
        ),
      smoke: z
        .boolean()
        .default(false)
        .describe(
          "Play the whole smoke suite whatever the branch changed, such as for networking work outside the profile's scenarios.smokeWhen globs; default plays the scenarios its diff calls for.",
        ),
      keep: z
        .boolean()
        .default(false)
        .describe('Keep the branch and its worktree; default removes them once merged and clean.'),
      wait: z.coerce
        .number()
        .nonnegative()
        .default(1800)
        .describe(
          "Seconds to wait for a running gate or other holder of the main checkout's lease before the pull; default 1800.",
        ),
      classWait: z.coerce
        .number()
        .nonnegative()
        .default(120)
        .describe("Seconds to wait for the editor's class cache after the refresh; default 120."),
    })
    .strict(),
  positional: ['branch', 'evidence'],
  job: true,
  dev: true,
  handler: mergeBranch,
  text: mergeText,
})
