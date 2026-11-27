import { z } from 'zod'

import { define, type Context } from '../../core/operations.ts'
import { closeIssues } from './merge-close.ts'
import { forget, gatherEvidence, givesNew, keep, recallInput } from './merge-fields.ts'
import {
  awaitsHuman,
  checkPrFields,
  defaultBranch,
  ensurePr,
  findPr,
  mergePr,
  signOffLabel,
} from './merge-pr.ts'
import { pullMerged } from './merge-pull.ts'
import { pruneLanded, removeMerged } from './merge-remove.ts'
import {
  assertUntouched,
  fetchLanded,
  landedReport,
  pushChecked,
  updateBranch,
} from './merge-steps.ts'
import {
  acceptedFailed,
  branchWorktree,
  landingCheckout,
  mergeTarget,
  type MergeInput,
  type MergeTarget,
  type MergeReport,
} from './merge-target.ts'
import { mergeText } from './merge-text.ts'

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
    tests: null,
    scenarios: null,
    pushed: null,
    pr: null,
    pulled: null,
    refresh: null,
    removed: null,
    closed: [],
    adoptedJobs: [],
    warnings: [],
    next: null,
  }
}

/**
 * Lands the branch in the checkout that holds the branch it lands on (landingCheckout): --into's,
 * given or kept by the run before, else the main checkout.
 */
function mergeBranch(ctx: Context, given: MergeInput): Promise<MergeReport> {
  const { into } = recallInput(branchWorktree(ctx.ws, given.branch), given)
  const landing = landingCheckout(ctx.ws, into)
  return landBranch(landing.root === ctx.ws.root ? ctx : { ...ctx, ws: landing }, {
    ...given,
    into,
  })
}

/**
 * The report once the branch is checked and pushed with its PR open, or as landed: the branch in
 * the remote's copy already (its PR merged by an earlier run, or closed once it was), or its PR
 * merged.
 */
async function pushedOrLanded(
  ctx: Context,
  run: Readonly<{ given: MergeInput; input: MergeInput }>,
  report: MergeReport,
): Promise<MergeReport> {
  const landed = await fetchLanded(ctx, report)
  if (landed !== null) return landed
  // A PR closed without merging is refused here, before anything is pushed.
  const found = findPr(ctx, report)
  if (found.kind === 'merged') return landedReport(ctx.ws.root, report)
  // New fields or evidence for an open PR, such as a second sign-off round's, rewrite its body.
  const plan = { open: found.kind === 'open' ? found.pr : null, revise: givesNew(run.given) }
  checkPrFields(run.input, report, plan)
  const pushed = await pushChecked(ctx, await updateBranch(ctx, run.input, report))
  return ensurePr(ctx, run.input, pushed, plan)
}

async function landBranch(ctx: Context, given: MergeInput): Promise<MergeReport> {
  const target = mergeTarget(ctx.ws, given.branch, () => defaultBranch(ctx))
  // The pull at the end fast-forwards the landing checkout over the branch's paths.
  assertUntouched(
    ctx.ws.root,
    ctx.ws.isWorktree ? `The worktree holding ${target.into}` : 'The main checkout',
    given.branch,
  )
  // A run that stopped before the PR opened (a conflict, a failed check) kept its fields for this.
  const input = recallInput(target.worktree, given)
  // Kept before the evidence is checked, so a rerun without an item it refuses needs no field again.
  keep(target.worktree, input)
  let report = firstReport(ctx, target, input)
  keep(report.worktree, input, report.evidence)
  report = await pushedOrLanded(ctx, { given, input }, report)
  if (report.pr !== null) {
    if (awaitsHuman(report.pr))
      return {
        ...report,
        state: 'awaiting-human',
        next: `${report.pr.url} waits for the human's approving review (it is labelled ${signOffLabel}). Run merge ${report.branch} again once they approve it or remove the label: it merges then.`,
      }
    mergePr(ctx, report)
  }
  // Before forget: a run stopped after the merge recalls closes, and closes only those still open.
  report = await closeIssues(ctx, input, report)
  // The branch has landed: a later run starts afresh.
  report = await forget(report)
  report = await pullMerged(ctx, input, report)
  if (!input.keep) {
    report = await removeMerged(ctx, report, input)
  }
  return { ...(await pruneLanded(ctx, report)), state: 'merged' }
}

const text = (description: string) => z.string().min(1).optional().describe(description)

define({
  name: 'merge',
  description: `Land a finished branch on the main checkout's current branch as a GitHub pull request, from the main checkout, or with --into on a branch another checkout holds: the coordinator's way to land a sub-agent's work. In order: copy its evidence; merge the remote's copy of the current branch into the branch in its worktree, committing through its commit hooks there, which check and never stage (what a hook stages lands in the merge commit) (a branch that holds it already needs no merge); then run the gate there (godot-dev verify) on the commit the branch now holds, however it came, pushed or not; then run there the GUT tests its diff against the branch it lands on reaches (as godot-dev test --since that branch picks them, every test for a submodule's new commit; none when it reaches none, or the profile runs a tests.command, and the result's tests field, and its text, name them and why; the pass an earlier run gave the same tests on that commit's tree, with the same engine, toolkit, caps and environment Godot gets there (the .env files Bun loads in the worktree, whose settings outrank merge's own, and their values; GODOT, CHECK_TEST_LIMIT and godot-dev's own GODOT_DEV_ settings; no other variable merge inherits, so a game that reads one sets it in the worktree's .env), returns at once, its text naming that test job); then, when its profile has a smoke suite, play there, in one scenario run, the scenarios its diff against the branch it lands on calls for, the only scenarios a branch must pass to land: the checks scenario affected names for the diff (as scenario affected --since that branch selects them, including its smoke suite and coverage matches for any file every check loads), with the whole smoke suite added when a changed path matches the profile's scenarios.smokeWhen globs (what affected-scenario discovery can't see through: the main scene, autoloads, networking and spawning, the scenarios, the tools) or --smoke is given, and with --sweeps the sweeps it names for the diff (else a sweep plays only by name or --suite); none when it names none and nothing adds the suite (a docs-only branch) (the gate and each scenario return the pass an earlier run gave on that exact tree, so a branch behind master, whose merge makes a new tree, checks again); --suite <name> plays that profile suite too, shot scenarios included; the result's scenarios field, and its text, name the choice and its reason; push the branch; open a PR whose body fills the main checkout's .github/pull_request_template.md (its closing line with the issues' (closes, then refs as Part of #n: a ticket's chunk lands with refs: [<ticket>] and its last chunk closes it), each placeholder comment with the field its **Label:** or section heading names, Blast Radius being blastRadius, PR_TEMPLATE_FIELD naming one merge lacks; the evidence pinned is listed under After by path, never as images); merge it with a merge commit (gh pr merge --merge), only if its head is the commit pushed and the target's tip on the remote is still the one the checks ran against (else, or with the target gone, TARGET_MOVED, retryable, details.state target-moved, the PR left open: run it again, which merges in the new tip and checks it); pull, refresh the open editor (restarting it when the rescan leaves classes the branch deleted) or import; and remove the worktree, the branch and its remote copy (by name, so nobody pushes to a topic branch while it lands), copying the worktree's jobs into this checkout's by id first, so job inspect and job wait still find the job IDs its issue cites, and moving each file git ignores there that nothing rebuilds (all but the generated folders godot-dev clean lists, such as .godot/, and godot-dev's own state under .tmp/godot-dev/) to the main checkout's .tmp/evidence/<as>/scratch/, at its path in the worktree, so a worker's ignored patches and probes outlive it (the result's scratch field, and its text, name each). Once GitHub has merged the PR, each cleanup step that fails (closing issues, forgetting the input kept for a rerun, the worktree's removal with its scratch and jobs, which keeps it and its branch, deleting the branch or its remote copy, pruning, or a branch that moved on since, BRANCH_KEPT) is a warning in the result's warnings ({step, code, message}) and its text, not an error: the steps after it still run and the run ends merged. A PR needing the human's sign-off (humanCheck, or door one-way) is labelled ${signOffLabel} and stops in state awaiting-human, not an error; a rerun merges it once someone other than the PR's author approves it (an APPROVED review; reviewDecision stays empty without branch protection) or removes the label. Until the branch lands, its worktree keeps each run's PR fields, closes, refs, humanCheck, as and evidence, so a rerun, after a stop (a refused evidence item, a conflict, a failed gate, test or smoke) or on an open PR, needs none of them again, and one given again replaces the kept one (evidence adds to it). A rerun that finds the PR open leaves it as it is when it gives no PR field, closes, refs or evidence; given any, as for a second sign-off round, it rewrites the PR's title and body from the template with them and the kept rest, and pr.rewritten and its text say so (labels stay as they are). The branch's newest PR into the target is found in any state: a merged one has landed, and one closed without merging fails PR_CLOSED (details.state pr-closed) before anything is pushed, as merge never opens a PR over one a human closed: reopen it (gh pr reopen <n>), then run it again; one closed once the branch is in the target has landed. A run lacking a PR field fails PR_FIELDS_REQUIRED (details.missing names them) before the gate, the smoke and the push, when no PR is open or it would rewrite the open one. Returns state merged or awaiting-human. Staged or unstaged changes or untracked files git doesn't ignore in the branch's worktree fail UNCOMMITTED_CHANGES (details.files names them) before its gate, as its checks would judge files merge doesn't push. The gate, the tests and the scenarios judge the commit HEAD holds once the target is in, on that commit's own files: Godot is given a private project holding a reflink copy of each file the commit tracks, as the worktree holds it (an LFS file whole), not the worktree's folders, so a file git ignores there (a local resource, a leftover) is no part of a verdict, a file Godot rewrites there (an .import file) leaves the worktree's alone, and only the import cache (.godot/) and the worktree's .env come from outside the commit; on a filesystem without reflinks the copies are links to the worktree's files, with a warning. A tracked symbolic link stays a link, and a submodule gives its tracked files when it is clean at the commit its gitlink pins, else fails SUBMODULE_DIRTY or SUBMODULE_MOVED. Before any check runs (so before any pass is reused): an asset Godot imports (a texture, a sound, a model, a font, a CSV, a GLSL file) committed without its .import file fails IMPORT_FILE_MISSING naming each (commit the .import files godot-dev import writes; a data CSV carries one with importer="keep"); a tracked symbolic link that is absolute, leaves the project or names nothing the commit holds fails LINK_OUTSIDE_TREE naming each; and the files godot-dev itself reads from the worktree (godot-dev.json, the scenario manifest, its runner and each recipe's driver) must be the commit's own, so one git ignores there or one that differs fails INPUT_NOT_COMMITTED naming it, checked again after each check; a scenario run on the commit plays only a driver it holds (DRIVER_NOT_COMMITTED). The PR lands exactly that commit: one (or a hook it runs) that leaves files that commit lacks fails UNCOMMITTED_CHANGES naming them, and one that moves HEAD fails HEAD_MOVED, nothing pushed; the push sends that commit itself, once the branch still stands there (else UNCHECKED_HEAD) and it holds the target's tip they ran against (else TARGET_NOT_IN_HEAD; details.state unchecked-head), nothing pushed. merge writes only the branch's remote copy (the PR's head) and, once it lands, that copy's deletion; the branch it lands on changes only by the PR's merge. So the branch given may be neither the one it lands on nor the repository's default branch (as gh repo view names it): either fails INVALID_ARGUMENT before anything runs, and a repository gh names no default branch for fails DEFAULT_BRANCH_UNSET (set it with gh repo edit --default-branch, or point gh at the repository with gh repo set-default). Uncommitted changes in the landing checkout to a path the branch changes fail UNCOMMITTED_CHANGES (details.files names them) before anything merges; its other uncommitted changes stay in place through the pull. A worktree setup hasn't readied (LFS files still pointers, or no import cache) fails SETUP_REQUIRED before anything merges: run godot-dev setup there. Other errors carry details.state: conflicted (MERGE_CONFLICT: resolve and git add the named files in the worktree, run it again), gate-failed (MERGE_COMMIT_FAILED, or GATE_FAILED on a branch holding master already: fix and commit in the worktree, run it again), tests-failed (TESTS_FAILED, its message naming each failed test, or the test run's own code and details: fix and commit in the worktree, run it again), gate-busy (retryable: the gate, the tests or the scenarios gave up waiting on the machine, keeping their code, such as RESOURCE_BUSY or LOW_MEMORY, and details, ran past merge's 30-minute wait, PROCESS_TIMEOUT, or were ended by a signal, PROCESS_KILLED: run it again once the machine frees); a retryable failure of their own keeps its code, message and retryable in their step's state, smoke-failed (SMOKE_FAILED, its message naming the scenarios and why: fix and commit in the worktree, run it again; a flaky scenario is a bug: fix its cause, or raise it as an issue when the fix isn't trivial). Every evidence item is checked before anything merges (EVIDENCE_REJECTED names each); a job is evidence once it passed, and a failed one is refused (EVIDENCE_FAILED, naming its failures) unless the item cites it as ${acceptedFailed}<id>, which pins it and lists it in the PR as failed with the checks it failed, for a landing whose known failures are accepted. Uses gh as the session's account.`,
  schema: z
    .object({
      branch: z
        .string()
        .min(1)
        .describe("The branch to land, usually a sub-agent's worktree branch."),
      into: z
        .string()
        .min(1)
        .optional()
        .describe(
          "The branch to land on, such as a second integration branch, from any checkout: merge acts on the checkout that has it checked out (a worktree's, or the main one's) as on the main checkout otherwise: its PR's base, the pull and the refresh, and the store the branch's jobs go to (its evidence goes to the main checkout's .tmp/evidence either way, so it outlives that checkout). Off the repository's default branch, where GitHub ignores a PR's Closes lines, merge closes each closes issue still open itself once the PR merges, with a comment naming the PR and the branch (the result's closed lists them). Kept for a rerun until the branch lands. Default: the main checkout's current branch, run from the main checkout.",
        ),
      evidence: z
        .array(z.string())
        .default([])
        .describe(
          `Paths in the branch's worktree (such as .tmp/shots, or .agents/worktrees/x/.tmp/godot-dev/evidence/ID from the main checkout) or under the main checkout's .tmp (relative or absolute), or job ids from its jobs (each passed; a failed job is refused unless given as ${acceptedFailed}<id>, which pins it and lists it in the PR as failed with its failed checks, for known, accepted failures), copied or pinned into the main checkout's .tmp/evidence/<as>/ before anything else (a job by its id, a path at its place under the folder the run's paths share, so holster/report.json and red/report.json stay two; one already there, as an earlier run left it, stays; two items that would land on one path, one an earlier run copied included, fail EVIDENCE_CLASH before anything merges) and listed in the PR's Evidence; on the command line, the words after the branch, or --evidence once an item; default none.`,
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
          'Issue numbers the PR closes, such as 261 (on the command line, --closes 261, the flag once a number); the PR body gets a line each: Fixes #n for an issue labelled environment, else Closes #n; on a PR into a branch other than the default one, merge closes them itself once it merges. Opening the PR needs closes or refs, at least one.',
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
          "Add the whole smoke suite to the scenarios the diff calls for, whatever the branch changed, such as for networking work outside the profile's scenarios.smokeWhen globs; default adds it only for a path those globs match.",
        ),
      sweeps: z
        .boolean()
        .default(false)
        .describe(
          'Play the sweeps scenario affected names for the diff too (the recipes marked sweep whose coverage includes a changed file), so a landing runs the drawn checks it reaches without a curated --suite; they draw on the GPU, taking its lease, so a landing waits its turn and holds the card while they play. Default false: sweeps are judged by a human, and a default landing plays only checks.',
        ),
      suite: z
        .string()
        .min(1)
        .optional()
        .describe(
          "A suite of the profile's scenarios.suites to play too, beside the scenarios the diff calls for (or --smoke's), such as an integration branch's always-run set; its scenarios that take shots play as well, on the GPU, and its checks headless, as scenario run picks. Unknown, it fails UNKNOWN_SUITE (state smoke-failed) before the push. Not kept for a rerun. Default: only the diff's choice.",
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
