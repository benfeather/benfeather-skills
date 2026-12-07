---
name: start
description: Ben's entry point to his workflow. Routes work from idea to ready-to-test handoff, with the non-negotiables and principles every step keeps.
disable-model-invocation: true
---

# Start

Place the task on the workflow below, load the skill for the step it has reached, and follow it. Each skill hands on to the next; come back here when one ends without naming where to go.

## The workflow

New work runs down this line. Join it at the step the work has reached: a change Ben can state in one sentence goes straight to the change, then verify.

1. **grilling**: an idea, plan or decision isn't settled. Work it with Ben until the design holds.
2. **prototype**: a fork an agent can settle by running something. Build the variants, let Ben try them, take the answer back to grilling.
3. **to-spec**: the design is agreed. Publish a rolling spec: the destination and its proof predicate, the next milestone in full, the rest as one-liners.
4. **to-tickets**: the spec's next milestone needs tickets. Riskiest unknown first.
5. **implement-spec**: tickets are ready. It runs them through **orchestrator** and **worker**.
6. **no-comments**, then **code-review**: the spec's work is done.
7. **verify**: the work is done. End on its ready-to-test handoff, the last thing Ben sees.
8. **triage**: Ben's feedback or a bug report comes back. It lands as issues linked to the spec, and anything that contradicts a spec decision goes back through grilling.

## Side paths

- A bug, a failure or a slowdown: **diagnosing-bugs**. Build or fix test-first: **tdd**.
- Code that's hard to change or test: **improve-codebase-architecture**.
- Editing a skill, `AGENTS.md` or `CLAUDE.md`: **writing-for-agents**. Auditing agent-facing prose: **no-prose**.
- A failure in a third-party tool or package: **upstream-bug**.
- A PR body: **pr**.
- A session must end or a usage limit is near: **wrap-up**.

## Non-negotiables

Each line is a trigger, then the action it demands.

- The repo has no `docs/agents/`: run **setup** before any other skill.
- A fork running something could settle: prototype or measure it, and bring Ben the result.
- A decision that depends on feel: a `ready-for-human` ticket for an early playable slice, blocking its dependents.
- Two fixes sharing one premise fail the same gate: write the premise down and test it before a third fix.
- Ben corrects the same mistake twice: **correct**, so a check catches it next time.
- Ben asks whether to do something, or shows an approach: give your real judgement; "no" and "this doesn't earn its place" are answers.
- A task ends, however small: **verify**'s ready-to-test handoff, each claim with its evidence and the committed check that reruns it.

## Principles

Read a principle's reference in full before you apply it. Code shape lives in **codebase-design**, **coding-standards** and **domain-modeling**.

- [attack-the-premise](references/attack-the-premise.md): repeated failures at one gate indict the premise the fixes share.
- [fix-root-causes](references/fix-root-causes.md): fix the first place the system went wrong, not where it surfaced.
- [subtract-before-you-add](references/subtract-before-you-add.md): remove dead weight first, then build on the simpler base.
- [guard-the-context-window](references/guard-the-context-window.md): bulk goes to a delegate; the main thread keeps summaries.
- [never-block-on-the-human](references/never-block-on-the-human.md): never block on what an agent can settle; always gate on what only Ben's senses can judge.
