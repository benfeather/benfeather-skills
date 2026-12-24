---
name: to-spec
description: 'Turn the current conversation into a spec and publish it to the issue tracker, without a new interview. Use when grilling has settled a plan and it needs writing down.'
---

Write up the conversation as a spec and publish it on the project's issue tracker, labelled `ready-for-agent`. `docs/agents/` names the tracker and the labels; if it is missing, run **setup** first.

**to-tickets** breaks the spec into tickets, and a builder works from it without the conversation. So it states every decided fact (a decision, or a finding one rests on) and every item still in fog, each once.

- A **decided fact** has one home: its statement, reason and check sit together, and whatever else needs the fact cites it. State it as it stood when the conversation ended, to the precision reached there: a value, a default, a format or a name the conversation settled appears exactly, and an alternative it rejected appears only as the reason for what replaced it.
- A **claim** is a decided fact the finished work can be observed to meet. Number it: tickets and the handoff cite a claim by number, so a published number keeps its claim. Its check reruns, at the highest seam that shows the claim, an existing seam before a new one. What only the user's senses can judge (feel, look, sound) is observed by the user, and the claim says so. The checks are the spec's done criterion: it is done when every claim is observed as stated.
- A detail the build needs that the conversation never reached is yours to settle: take the smallest choice the code supports, and mark it as the spec's own so the user can overturn it.
- **Fog** is what the conversation raised and left unsettled, and the spec leaves it open. For each item, give what was said, the claims that wait on it and what would settle it, so a builder settles it that way before building on it.
