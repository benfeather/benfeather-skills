---
name: to-tickets
description: "Break a spec, plan or conversation into tracer-bullet tickets with blocking edges, published to the tracker. Use when a spec's next milestone needs tickets before implementation."
---

# To Tickets

Turn the next milestone of a spec, a plan or this conversation into **tickets** on the tracker: tracer bullets that each name the **claims** they deliver and the tickets that **block** them. A worker reads a ticket with no conversation behind it, so each one stands alone.

The tracker's commands and the triage labels come from the project's `docs/agents/`. Where they are missing, ask the user to run `/setup`.

## The breakdown

Read the source whole (an issue with its comments) and the code it reaches. Write in the project's glossary terms, inside its ADRs.

- **Next milestone only.** Ticket the milestone the spec marks as next: what it teaches changes the ones after it. A source with no milestones is ticketed whole.
- **Claims.** A claim is one thing the spec promises, under its number. Each claim is delivered by tickets of this milestone or marked **later**, with the milestone that will deliver it. Where the source numbers no claims, its user stories or acceptance criteria are the claims, under their own numbers.
- **Riskiest unknown first.** Find the assumption that, proved wrong, changes the most tickets. The first ticket settles it on the real system with the thinnest slice or prototype that can, says why it goes first, and blocks each ticket that rests on its answer. An acceptance criterion that rests on a rule, threshold or tool behaviour nobody has measured hides an unknown of its own: a ticket ahead of it measures that, or the criterion is reworded to stand without it.
- **Tracer bullets.** A ticket cuts a narrow, complete path through every layer its behaviour crosses, is checkable on its own and fits one fresh context. Prefactoring that makes a slice easy is its own ticket, ahead of that slice.
- **Blocking edges.** A ticket is blocked only by the tickets that gate its start.
- **Wide refactors.** A mechanical change whose blast radius spans the codebase (a renamed column, a retyped shared symbol) can't land green as one slice, so sequence it as expand-contract. One ticket adds the new form beside the old. Tickets blocked by it migrate the call sites in batches sized by blast radius (a package, a directory). A last ticket, blocked by every batch, deletes the old form. Batches that can't stay green alone share an integration branch and all block one integrate-and-verify ticket, the only place green is promised.

## A ticket

A ticket has these headings, or the repo's own issue template carrying the same parts:

- **Parent**: the source's reference and milestone, and the deciding choices: each decision the source settled that shapes this ticket, with its reason, quoted or named.
- **Claims**: each claim the ticket delivers, copied under its number in the spec's words with how it is observed, and which part where it delivers only part. A ticket that delivers none (a prefactor, a proof) names the ticket it serves.
- **What to build**: the end-to-end behaviour the ticket makes work, as its user meets it. Name the file or module a worker starts from, and what another ticket owns. A list of the files a ticket may touch misses what the change drags in (tests, docs, config, lint baselines), and the worker stops to ask.
- **Acceptance criteria**: a checklist.
- **How to check**: the ticket's own procedure, written out in full: the commands and what they print, or for anything played or seen, the play steps (where to start, what to do, what to see). It observes each of the ticket's claims the way the spec says.

Code stays out, since it goes stale. The exception is a prototype's snippet that states a decision more exactly than prose can (a state machine, a schema, a type), trimmed to the decision and marked as the prototype's.

## Approve, then publish

Show the user the breakdown before anything is published: each ticket's title, claims, blockers and the behaviour it makes work, then the claims marked later and the riskiest unknown with its reason. Ask whether the granularity and the edges are right, and revise until they approve.

Publish blockers first, so each edge names a real identifier. Set edges, and make each ticket a child of the spec, the way the tracker doc says, with its native relationships where it has them. Label each ticket `ready-for-agent`. Leave the spec open and its body as it is; the coverage goes on it as a comment: each claim's number, then its tickets or `later`.
