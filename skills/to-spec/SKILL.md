---
name: to-spec
description: 'Turn the current conversation into a spec and publish it to the issue tracker, without a new interview. Use when grilling has settled a plan and it needs writing down.'
---

Write the conversation up as one spec and publish it on the project's issue tracker, labelled `ready-for-agent`. The conversation or `docs/agents/` names the tracker and its labels; with neither, run **setup** first.

**to-tickets** cuts tickets from the spec, a builder works from it without the conversation, and the user holds the finished work against it. All three read every line, so each decision has one home, a line or two that holds all of it: what was decided, never how the conversation reached it, and a reason only where it stops a builder taking the obvious approach the conversation rejected.

The spec is done when it has all of:

- every **decision**, as it stood when the conversation ended and to the precision reached there: a value, default, format or name appears exactly.
- everything **left out**, in one list: what the conversation dropped from scope is a decision too, and that list is what keeps it from being built.
- your **own choices**, in one list the user can overturn: only what the conversation never reached and a builder can't start without, each the smallest choice the code supports. The rest is the builder's to settle.
- the **fog**: each thing raised and left unsettled, with what waits on it and what would settle it. Leave it open.
- a **done checklist**: what to run and what must come out, a line each, covering every decided behaviour between them. Set apart what only one machine or only the user's senses can judge.
