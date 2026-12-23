---
name: to-spec
description: 'Turn the current conversation into a spec of claims and publish it to the issue tracker, without a new interview. Use when grilling has settled a plan and it needs writing down.'
---

Publish what the conversation settled as a **rolling spec** on the project's issue tracker, labelled `ready-for-agent`. `docs/agents/` names the tracker and the labels; if it is missing, run **setup** first.

Write it from the conversation and the code as it stands, with no new interview: **grilling** ends on a destination and claims the user confirmed, and those are what you publish. Where that confirmation is missing, or a claim lacks how it is observed, put them to the user in one round worded so "yes" confirms them, then publish.

A spec holds these parts, each in the shape its content wants rather than a template's:

- **Destination**: what is true when the work is done, in a sentence or two.
- **Claims**: each a sentence the user would recognise, beside how it will be observed; a table reads well. Number them: tickets and the handoff cite a claim by number, so a published number keeps its claim. The spec is done when every claim is observed as stated. Observe a claim with a check that reruns, at the highest seam that shows it, an existing seam before a new one. What only the user's senses can judge (feel, look, sound) is observed by the user, and the claim says so.
- **Decisions**: each with its reason, in the project's glossary terms and in line with its ADRs. The reason lets a later agent recognise evidence that contradicts the decision and bring it back to grilling. Name modules, interfaces and contracts, not file paths or code, which go stale before the work is built. The exception is a prototype's snippet that states a decision more precisely than prose can (a state machine, a schema, a type shape): inline it, trimmed to the decision and marked as a prototype's.
- **Milestones**: the next in full and each later one as a line, because what the next teaches will reshape the rest. Each states the outcome it ends on, not procedure: the steps belong to whoever builds it, with the code in front of them. When one ends, write the next in full in the same spec.
- **Out of scope**: what the conversation ruled out, so no ticket reopens it.
