---
name: verify
description: "Proves work on the real artifact with checks that rerun without an agent, and ends at the ready-to-test handoff. Use before calling any task done, or to build a repo's verification harness, benchmark, formal check or hillclimb."
---

# Verify

Done means ready for Ben to test: every claim proven on the real artifact, each proof a committed command that reruns without an agent, and the handoff below the last thing Ben reads.

## Claims

A **claim** is one thing the work promises, in a sentence Ben would recognise. A spec's work takes the spec's claims, in its words and under its numbers (a ticket: the ones it names). Other work takes every acceptance criterion and every behaviour a user can see.

The handoff accounts for each claim as verified, with its evidence and a committed command that reruns its check; as a question for Ben's senses; or as not verified, with the reason. A claim with no committed rerun is not verified.

## Proof

- **The real artifact.** Take the path a user takes and read the actual value: in a game, the drawn frame on the real render path with the real input; after a deploy, the client a user loads. A proxy proves some other claim: "it compiles", "it boots", a test that misses the changed path, a file's mtime, cached output, a delegate's report.
- **Red before green.** A check you have never seen fail may be unable to fail. Watch it go _red_ on the bug or on a deliberately broken variant, then _green_ on the change.
- **Suspect the observation first.** When a check surprises you, rule out a stale build, the wrong instance and the wrong file before you doubt the system.
- **Engine rules win.** In a Godot project follow the `godot` skill's `references/verify.md`, and in Blender the `blender` skill's. This skill adds the lever and the handoff around them.

## The lever

Do non-trivial work, and every proof, through a **lever**: a tool you can rerun (a test, a script, a codemod, a generator), committed, so it is a file in the diff. A diff with no lever proved nothing that reruns. The bar is triviality, not repetition: a couple of obvious edits need none.

- A check lives where it reruns without you: a test in the project's suite, else a script in its `scripts/` beside the code it checks, else a recipe in its harness.
- Prove the tool on a unit you did by hand, and keep it the smallest that does the job, safe to rerun.
- Prefer a deterministic tool to delegates. Delegates you do use share one recipe, pass condition and fences.

## The harness, and references

The project's harness, `docs/agents/verify.md`, says how to launch, check, drive and clean up the app, with a recipe per feature. Load a reference when its case comes up:

- A claim needs the running app and that file is missing: [references/harness.md](references/harness.md).
- A recipe fails because the app moved on: [references/harness-upkeep.md](references/harness-upkeep.md).
- A performance number, a hot path's included: [references/benchmark.md](references/benchmark.md).
- A promise tests reach poorly (event order, retries, state machines, parsers, unsafe code): [references/formal.md](references/formal.md).
- Repeated attempts to move one metric toward a target: [references/hillclimb.md](references/hillclimb.md).

## The ready-to-test handoff

Every task ends on it, however small: it is all Ben reads before he tests. Write it for a person (the `writing-for-humans` skill), under its four headings and the Quality block:

```markdown
**Run it:** `<command>`, or the steps from a clean checkout, as few as the project allows: which scene or page, what to press, where to look.

**What changed:** <one to three sentences on what Ben will see or can now do, leaving files and functions to the diff>

**Verified:**

- <claim, under its number in the spec>: <evidence>. Rerun: `<committed script or test command>`
- Not verified: <claim>, because <reason>.

**Quality:**

- Gate: `<command>`, <verdict> at `<head commit>`.
- Review: <reviewer and its provider>. <finding>: fixed in `<commit>`, or dismissed because <disproof>.
- Hot path: <path>, <measured number> against <budget>. Rerun: `<committed benchmark>`

**For your senses:**

- <question>, at <where to look>, compared with <what to compare it to>.
```

- **Quality**: a change you can state in one sentence carries Gate, plus Hot path where it touched one. Anything larger, a spec's work above all, carries all three lines. A line that applies but lacks its evidence stays, as "not done, because <reason>".
  - **Gate** is the project's whole gate (the command its docs or CI name), run on the head commit: a later commit means a rerun.
  - **Review** is the diff read against its spec by a fresh context (the `code-review` skill), on the other provider when one is available, else on your own.
  - **Hot path** has a line for each path the diff touches that has a budget, from the project's `docs/agents/performance.md` or the task. Where the diff touches none, the line says so.
- **For your senses** holds what only a person can judge: feel, look, sound, pacing, how readable a screen is. Ask a question pinned to a place ("Does the jump hang too long at its peak on the third platform?"), since "it feels right" is a claim nobody verified. What measuring could settle goes under **Verified**, measured.
- When your reader is an orchestrator, not Ben, your report carries the **Verified**, Gate and Hot path lines. The agent that ends the run gets the review and writes the handoff.
