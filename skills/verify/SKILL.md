---
name: verify
description: "Proves work on the real artifact with checks that rerun without an agent, and ends at the ready-to-test handoff. Use before calling any task done, or to build a repo's verification harness, benchmark, formal check or hillclimb."
---

# Verify

Done means ready for Ben to test. Prove every claim on the real artifact, leave a script that reruns each proof without an agent, and hand off with the questions only Ben's senses can answer.

## Prove it on the real artifact

- **The real thing.** Run the feature through the path a user takes, read the actual value, inspect the diff. In a game that means the drawn frame on the real render path and the real input. After a deploy, it means the client a user loads. A proxy proves nothing: "it compiles", "it boots", a test that never reaches the changed path, a file's mtime, cached output, a delegate's report.
- **Red before green.** A check you have never seen fail is a check you cannot trust. Make it go _red_ on the bug or on a deliberately broken variant, then _green_ on the change.
- **Suspect the observation first.** When a check surprises you, rule out a stale build, the wrong instance and the wrong file before you doubt the system.
- **Engine rules win.** In a Godot project follow the `godot` skill's `references/verify.md`, and in Blender the `blender` skill's. This skill adds the lever and the handoff around them.

## Build the lever

Do non-trivial work, and every proof, through a tool you can rerun: a codemod, a generator, a script, a test. The bar is triviality, not repetition: skip the tool only for a couple of obvious edits.

- Do the first unit by hand, then build the tool and prove it by rerunning it on that unit. Make it safe to rerun.
- Put each check where it reruns without you, in this order: a test in the project's suite, a script in the project's `scripts/` beside the code it checks, a recipe in the project's harness. Commit it.
- Build the smallest tool that does or proves the job, never a framework.
- Prefer a deterministic tool to fanning out to delegates. When you do fan out, give every delegate the same recipe, the same pass condition and the same fences, written once.
- The lever is a file in the diff. No script, test, codemod or recipe in the diff means you proved nothing that reruns.

## Steps

1. **List the claims.** Write each thing the change promises as a sentence Ben would recognise. Done when every acceptance criterion and every behaviour a user can see has a claim.
2. **Find the harness.** Read the project's `docs/agents/verify.md`: how to launch, check, drive and clean up the app, and one recipe per feature. When a claim needs the running app and the file is missing, build it with [references/harness.md](references/harness.md). When a recipe fails because the app moved on, repair it with [references/harness-upkeep.md](references/harness-upkeep.md).
3. **Prove each claim.** Run its check red, then green, and keep the evidence: the observed value, a log line, a screenshot path. Load the reference a claim calls for:
   - A performance number: [references/benchmark.md](references/benchmark.md).
   - A promise tests reach poorly (event order, retries, state machines, parsers, unsafe code): [references/formal.md](references/formal.md).
   - Repeated attempts to move one metric toward a target: [references/hillclimb.md](references/hillclimb.md).

   Done when each claim has a committed command that reruns its check, is marked as a question for Ben's senses, or is marked unverified with the reason.

4. **Hand off.** End every task, however small, on the ready-to-test handoff below, under its four headings. It is the last thing you give Ben.

## The ready-to-test handoff

Ben reads it to test the change straight away. Write it for a person (the `writing-for-humans` skill), in this shape:

```markdown
**Run it:** `<command>`, or the steps: which scene or page, what to press, where to look.

**What changed:** <one to three sentences on what Ben will see or can now do>

**Verified:**

- <claim>: <evidence>. Rerun: `<committed script or test command>`
- Not verified: <claim>, because <reason>.

**For your senses:**

- <question>, at <where to look>, compared with <what to compare it to>.
```

- **Run it** gets Ben from a clean checkout to the change in as few steps as the project allows.
- **What changed** speaks in what Ben sees and does, never in files or functions.
- **Verified** lists only claims whose rerun command is committed. A claim without one moves to "Not verified".
- **For your senses** asks what only a person can judge: feel, look, sound, pacing, how readable a screen is. Ask it as a question pinned to a place, such as "Does the jump hang too long at its peak on the third platform?", never as a claim that it feels right. A question you could settle by measuring belongs under **Verified**, measured.
- When your reader is an orchestrator, not Ben, put the **Verified** lines in your report. The agent that ends the run writes the handoff.
