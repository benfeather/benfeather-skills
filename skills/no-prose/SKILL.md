---
name: no-prose
description: 'Audit unstructured agent-facing prose, replace enforceable rules with code, types, lints, and tests, and prune remaining text by blinded ablation. Use for /no-prose.'
---

# No prose

Audit unstructured agent-facing text in scope, replace enforceable rules with executable code, types, lints, or tests, and keep only prose that proves its value under blinded ablation.

Scope defaults to the repository root, or to the directories and files the caller names.

## 1. Inventory and classify

List every unstructured agent-facing file in scope, including `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/**`, `.cursor/skills/**`, and architecture or spec docs. For multi-file audits, record each file's byte size and total bytes before and after edits. Classify each individual claim, not just whole files, into restates code or types, mechanically enforceable, or irreducible judgment call.

## 2. Enforce first and delete dead prose

Apply the `correct` skill's ladder (architecture, then types, then a lint, then a test) before ablating any prose.

1. Delete claims that restate code, types, package scripts, or rules an existing linter or compiler check already enforces.
2. Convert remaining mechanically enforceable claims in scope into types, typed APIs, lints whose error messages name the replacement, or tests. Verify each new check fails on a real violation, then delete the replaced prose completely. Never leave duplicate prose beside the check.
3. Never delete an operational, runtime, or security rule based on a speculative sketch for code you did not inspect or edit. Keep operational, risk, and policy guardrails until real enforcing code exists and passes verification.
4. Shrink always-on root files such as `AGENTS.md` and `CLAUDE.md` to concise survivors that checks cannot catch. Keep task-specific judgment calls in on-demand skills or path-scoped rules instead of moving them into always-on root files.

If zero prose survives Step 2, or if you are reviewing a single short file whose only survivors are concise unencodable operational or policy guardrails, stop here and reply concisely without adding an ablation section or byte-count ceremony. When the caller only asked for an audit and pruned files across multiple docs, close with a brief next-step pointer to Step 3 for the surviving prose instead of padding the reply with an unrun plan.

## 3. Run a blinded ablation eval on surviving prose

Run every eval through [`scripts/evals.sh`](scripts/evals.sh), from any repository: it runs `@benfeather/skill-evals` at the version released with this skill, and `bash <this skill's directory>/scripts/evals.sh --help` lists its commands. Its [README](https://github.com/benfeather/benfeather-skills/blob/master/packages/evals/README.md) defines fixtures, conditions and the scorecard.

1. Pick 1 or 2 representative real tasks from the repository, and write each as a fixture: the repository and commit, the prompt, an objective rubric, and checks that run automated stress or probe tests.
2. Pre-register the prune rule as the fixture's `keep` rule before running any condition, with the smallest condition as its baseline. `skill-evals` refuses to grade runs made under another rubric, keep rule or checks.
3. Build three condition folders that differ only in the text under test:
   - Condition A has the full current instructions and skills.
   - Condition B has domain-only instructions.
   - Condition C has minimal root instructions only, with zero skills and zero extra docs.
4. Run each condition 3 times: `evals.sh run --fixture <fixture> --condition <folder> --harness <claude|codex> --runs <runs>`.
5. Audit every run folder: `activation.json` lists the files the agent actually opened, and `transcript.jsonl` shows any cross-condition read of git history, sibling branches, or other runs. Count a run with a leak as a blinding defect.
6. Grade with `evals.sh scorecard --fixture <fixture> --runs <runs>`: it replays the checks on each run's diff and has the other vendor's model judge each pair of blinded diffs in both orders.

## 4. Report, prune by the rule, and encode failures

1. Report `scorecard.md` across Conditions A, B, and C (medians, spreads, check pass rates and keep verdicts), with byte sizes before and after.
2. List every doc and skill that was never opened, every leak or blinding defect found in transcripts or artifacts, and every case where extra text helped or hurt.
3. Delete every doc, rule, or skill that fails the pre-registered prune rule. Never rationalize keeping prose that missed the bar.
4. Convert every recurring failure mode seen across replicates into a test, type, or lint instead of adding new prose.
