# Specs

What a game feature's design doc, spec and tickets need, on top of whatever format the project uses for them.

## Pillars and experience

- **Pillars** are 3 to 5 ranked statements of the experience ("Co-op over solo", "Tension, not twitch"). Ranking them lets a trade-off be resolved by pointing to one. A feature that serves none is cut or questioned.
- **Work from the experience to the rules** with MDA. The _aesthetic_ is what the player should feel (challenge, fellowship, discovery, expression, fantasy, sensation, narrative, submission). The _dynamics_ are the behaviour that produces it in play. The _mechanics_ are the rules and data that produce those dynamics. Write all three for a feature, then work forward again from each mechanic to the dynamics it could produce unintentionally.

## The one-page design

Before a full spec, one page answers:

- the fantasy, and who it's for;
- the problem it solves, and the hypothesis that it will;
- the player's verbs and the decision loop they make;
- the rules and their boundaries, including how the player succeeds, fails and gets feedback;
- dependencies, and what's out of scope;
- the open question a prototype must answer, how it will be tested, and who decides.

Expand it into a longer spec only when complexity needs it.

## The spec checklist

A spec for a game feature has these, beyond the project's own sections:

- **Rules with numbers**, each with its tuning place: "falls under 4 m deal no damage, 6 m deals 30, 8 m deals 70; tuned on the drop course".
- **What must not change**: the balance numbers and guard metric of the skill's looks-apart-from-difficulty rule.
- **Shared foundations first**: list the shared code a feature needs (one climbing system, one 3D-sound path) as the first tickets, before the feature tickets.
- **A performance budget** at the worst-case count, on the target hardware's frame (the `godot` skill's performance doc).
- **Multiplayer**: who has authority, and what each copy sees ([coop.md](coop.md)).
- **Dev affordances** as part of the scope, not an afterthought. These are test zones in the grey box (frozen targets, god mode, a range, a course of labelled limit pairs), debug commands to set any state, and a debug view of what the AI is thinking.
- **Playtest**: exactly how the human sees the feature, such as the scene, the command, where to stand and what to expect.
- **Out of scope**: said explicitly, especially difficulty tuning when the feature is about looks or feel.
- **Glossary**: new terms, and any ambiguous term split by who it applies to ("Monster Climb" and "Player Climb"), updated in the same change.

## Tickets

A ticket is buildable without asking. It says what to build in concrete terms (speeds, file names, debug commands, log lines, docs to update), and has **Done when** criteria that a run can check: "a 4 m drop does no damage; 6 m takes 30; a late joiner sees the same health". Tickets for look work add a capture and go to the human.

## Scope and cutting

- Before prototyping, set a cap (time or calls), the evidence that would count, and the decision it feeds: keep, change or cut.
- Add polish and content only once the feature's question is answered.
- Order work by risk: the riskiest unknown is prototyped first, and a vertical slice comes after the prototypes, not instead of them.
- **Research before building** anything that depends on outside assets, licences or engine limits. Settle those in writing first.
- **Scout the current state with numbers** before designing a change to it ("packs arrive from at most 3 of 8 sectors"), so the design aims at the measured cause.
