---
name: start
description: Ben's entry point to his workflow, from an idea to the ready-to-test handoff.
disable-model-invocation: true
---

# Start

Place the task on the workflow, load the skill for the step it has reached, and follow it. Come back here when a skill ends without naming the next. The non-negotiables hold at every step, whichever skill is loaded.

## Non-negotiables

Each line is a trigger, then the action it demands.

- Evidence contradicts a ticket or the spec (something it names isn't there, its premise proves false), or a second approach fails: pivot. Name and test the premise ([attack-the-premise](references/attack-the-premise.md)), stop building on it, report it with what you observed against it, and go back one step: a ticket to **to-tickets**, a spec decision to **grilling** with Ben. Sunk work is no reason to push on.
- Ben corrects an agent's work for the first time: fix it, say in one sentence why it happened, then shift left: change the earliest step that could have caught it, with the strongest mechanism that fits, a check that fails on the mistake (a type, a lint, a test) before skill or doc text. The same correction again: **correct**.
- Tickets are ready to build: do one that fits one context in this thread. Two or more that can run at once, or work that won't fit, go to **orchestrator**. Either way the review goes to a fresh context, which doesn't share the author's assumptions.
- One of our tools or skills misled you, slowed you or made you script around it: file an issue where its fix lands (these skills, `godot-cli` and `blender-cli`: `benfeather/benfeather-skills`), naming what you ran, what happened and what you expected. Search first and comment on a match, then carry on.
- A fork that running something could settle: prototype or measure it, and bring Ben the result.
- A decision only Ben's senses can judge (feel, look, sound, product direction): a `ready-for-human` ticket for an early playable slice, blocking its dependents. The rest keeps moving.
- Ben asks whether to do something, or shows an approach: give your real judgement; "no" and "this doesn't earn its place" are answers.
- A task ends, however small: **verify**'s ready-to-test handoff, each claim with its evidence and the committed check that reruns it.
- The repo lacks something the task didn't ask for (tooling, a cleanup): leave it, offer it in one line of the handoff, and do it on Ben's word. The diff holds the task and what these lines demand of it.

## The workflow

New work runs down this line in one unit, the **claim**: a sentence Ben would recognise, with how it will be observed. Join at the step the work has reached: a change Ben can state in one sentence goes straight to the change, then verify.

1. **grilling**: an idea, plan or decision isn't settled. Work it with Ben until the design holds.
2. **prototype**: a design fork that running something settles. Ben tries the variants, and the answer goes back to grilling.
3. **to-spec**: the design is agreed. Publish the spec: what the conversation settled, and each question it left open as fog.
4. **to-tickets**: the spec needs tickets. Riskiest unknown first.
5. **orchestrator**, or this thread: tickets are ready. The non-negotiable above says which.
6. **no-comments**, then **code-review**: the spec's work is done.
7. **verify**: the work is done. It proves each claim and ends on the ready-to-test handoff with its Quality block, the last thing Ben sees.
8. Ben's feedback on a build or a bug report comes back: it lands as issues linked to the spec, and anything that contradicts a spec decision goes back through grilling.

Every skill assumes GitHub issues through `gh`, the labels `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` and `wontfix`, and `GLOSSARY.md` and `docs/adr/` at the root, unless the repo's AGENTS.md says otherwise.

## Side paths

- A bug, a failure or a slowdown: **diagnosing-bugs**. Build or fix test-first: **tdd**.
- Code that's hard to change or test: **improve-codebase-architecture**.
- Editing a skill, `AGENTS.md` or `CLAUDE.md`: **writing-for-agents**. Auditing agent-facing prose: **no-prose**.
- An issue, a comment or a pull request on a GitHub repo, or a failure in a third-party tool or package: **contribute**.
- A session must end or a usage limit is near: **wrap-up**.

## Principles

Code shape lives in **codebase-design**, **coding-standards** and **domain-modeling**.

- **Fix root causes**: fix the first place the system went wrong, not where it surfaced. When the state behind a symptom should never exist, a guard, retry or clamp there hides the bug: find what produced it, and fix every place with the same fault.
- **Settle or gate**: Ben supervises asynchronously, so a question an agent could answer stalls the run. Make and record a choice you can undo, unless a ticket or the spec already decided it. An action that can't be undone or that leaves the machine (a force-push to a shared branch, a deploy, deleting data, a message to someone) waits for his yes. Batch what you ask, each question with your recommended answer.
- **Subtract before you add**: remove what a system no longer needs before building on it, in its own commit so each is reviewed alone. Design for the cases that happen, adding guards and validators only where the spec demands them.
- **Guard the context window**: the main thread's context is the run's working memory. A repo survey, outside research or a large artifact (a log, a trace, a long diff) goes to a delegate that returns `file:line` findings, and decisions and the next step go in a committed record a fresh agent can resume from.
