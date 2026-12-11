// merge check, an optional extension: `extensions: ["godot-cli/merge"]` in godot-cli.json.

import { z } from 'zod'

import { workspace } from '../../core/context.ts'
import { define, type Context } from '../../core/operations.ts'
import { copyEvidence, evidenceFolder } from './merge-evidence.ts'
import { updateBranch } from './merge-steps.ts'
import { acceptedFailed, mergeTarget, type MergeInput, type MergeReport } from './merge-target.ts'
import { mergeText } from './merge-text.ts'

/**
 * Checks the branch for landing: copies the evidence given, merges the target in and runs the
 * checks on the commit that comes of it, then keeps the passed checks' jobs beside that evidence.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns The merge report.
 */
async function checkBranch(ctx: Context, input: MergeInput): Promise<MergeReport> {
  const { into, worktree } = mergeTarget(ctx.ws, input.branch, input.into)
  const folder = evidenceFolder(ctx.ws, input)
  // The evidence goes first, so an item it refuses fails before any check runs.
  const given = copyEvidence(ctx.ws, { worktree, folder, items: input.evidence })
  const first: MergeReport = {
    branch: input.branch,
    into,
    worktree,
    evidence: given,
    update: null,
    tests: null,
    scenarios: null,
    jobs: [],
    checked: null,
  }
  const report = await updateBranch(ctx, input, first)
  // The jobs live in the worktree's store, which goes when the landing removes it.
  const jobs = copyEvidence(workspace(worktree), {
    worktree,
    folder,
    items: report.jobs,
    kept: given,
  })
  return { ...report, evidence: [...given, ...jobs] }
}

define({
  name: 'merge check',
  description: `Check a finished branch for landing on its target (--into, default the main checkout's current branch), from any checkout of the repository, and print the verdict and the commit it judged (checked): the Godot half of a landing, which the orchestrator skill's land.sh runs as its --check before it pushes, merges and cleans up itself. merge check pushes nothing, opens no PR and removes nothing. In order, in the branch's worktree: copy the evidence given into the main checkout's .tmp/evidence/<as>/; merge the target's tip into the branch (none when it holds it already), committing through the commit hooks there, which check and never stage; then run the gate (godot-cli verify) on the commit the branch now holds; then the GUT tests its diff against the target reaches (as godot-cli test --since the target picks them, every test for a submodule's new commit; none when it reaches none, or the profile runs a tests.command; a pass an earlier run gave the same tests on that tree, with the same engine, toolkit, caps and environment Godot gets there, is reused, its text naming that job); then, when its profile has a smoke suite, the scenarios its diff calls for, as scenario affected --since the target selects them, with the whole smoke suite added when a changed path matches the profile's scenarios.smokeWhen globs or --smoke is given, and with --sweeps the sweeps it names (the gate and each scenario reuse a pass on that exact tree); --suite <name> plays that profile suite too. Once all pass, it copies their jobs, and each earlier job whose pass one reused, into the same evidence folder, so they outlive the worktree; a retry that copies what the folder already holds is accepted. The result's tests and scenarios fields, and its text, name the choice and why; verdict and cases hold a case each check; checked is the commit they passed, which a landing fast-forwards its target to. Staged or unstaged changes or untracked files git doesn't ignore in the worktree fail UNCOMMITTED_CHANGES before its checks, as they would judge files a landing doesn't push. The checks judge the commit's own files: Godot gets a private project of reflink copies of each tracked file (an LFS file whole), not the worktree's folders, so an ignored file is no part of a verdict; only the import cache (.godot/) and the worktree's .env come from outside it. A tracked symbolic link stays one; a submodule gives its tracked files when it is clean at its gitlink, else SUBMODULE_DIRTY or SUBMODULE_MOVED. Before any check: an asset Godot imports committed without its .import file fails IMPORT_FILE_MISSING; a tracked link that is absolute or leaves the tree fails LINK_OUTSIDE_TREE; and godot-cli.json, the scenario manifest, its runner and each recipe's driver must be the commit's own, else INPUT_NOT_COMMITTED (DRIVER_NOT_COMMITTED for a driver). A check that leaves files the commit lacks fails UNCOMMITTED_CHANGES, and one that moves HEAD fails HEAD_MOVED. A worktree setup hasn't readied fails SETUP_REQUIRED: run godot-cli setup there. A branch with no worktree fails MERGE_NEEDS_WORKTREE. Other errors carry details.state: conflicted (MERGE_CONFLICT: resolve and git add the named files in the worktree, run it again), gate-failed (MERGE_COMMIT_FAILED, or GATE_FAILED), tests-failed (TESTS_FAILED, naming each failed test, or the test run's own code), smoke-failed (SMOKE_FAILED, naming the scenarios and why; UNKNOWN_SUITE), gate-busy (retryable: RESOURCE_BUSY, LOW_MEMORY, PROCESS_TIMEOUT past its 30-minute wait, or PROCESS_KILLED: run it again once the machine frees). Every evidence item is checked first (EVIDENCE_REJECTED names each); a job is evidence once it passed, and a failed one is refused (EVIDENCE_FAILED) unless cited as ${acceptedFailed}<id>.`,
  schema: z
    .object({
      branch: z
        .string()
        .min(1)
        .describe("The branch to check, usually a sub-agent's worktree branch."),
      into: z
        .string()
        .min(1)
        .optional()
        .describe(
          "The branch it lands on, whose tip it merges in and diffs against; default the main checkout's current branch.",
        ),
      evidence: z
        .array(z.string())
        .default([])
        .describe(
          `Paths in the branch's worktree or under the main checkout's .tmp (relative or absolute), or job ids from its jobs (each passed; a failed one only as ${acceptedFailed}<id>), copied or pinned into the main checkout's .tmp/evidence/<as>/ before anything else, so they outlive the worktree (a job by its id, a path at its place under the folder the paths share; two items on one path fail EVIDENCE_CLASH); on the command line, the words after the branch, or --evidence once an item; default none.`,
        ),
      as: z
        .string()
        .optional()
        .describe(
          'The evidence folder name, such as an issue number; default the branch with / made -.',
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
          'Play the sweeps scenario affected names for the diff too, so a landing runs the drawn checks it reaches without a curated --suite; they draw on the GPU, taking its lease. Default false: sweeps are judged by a human, and a default check plays only checks.',
        ),
      suite: z
        .string()
        .min(1)
        .optional()
        .describe(
          "A suite of the profile's scenarios.suites to play too, beside the scenarios the diff calls for, such as an integration branch's always-run set; its shot scenarios play on the GPU. Unknown, it fails UNKNOWN_SUITE (state smoke-failed). Default: only the diff's choice.",
        ),
    })
    .strict(),
  positional: ['branch', 'evidence'],
  job: true,
  dev: true,
  handler: checkBranch,
  text: mergeText,
})
