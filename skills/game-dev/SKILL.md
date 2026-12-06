---
name: game-dev
description: Designs games and judges design work, engine-agnostic. Use for game systems and economies, levels and maps, feature specs, prototypes and playtests, game feel, AI behaviour, co-op, UX and accessibility, and art direction or asset sourcing.
---

# Game dev

Design knowledge for any engine. Building it in Godot is the `godot` skill's. The project's design docs win: read its pillars, glossary and the rules for the area first, and use its terms.

## Standing rules

- **The human judges feel and look. The agent measures faults.** Turn each note the human gives into a measurement you can rerun ("the turn reads robotic" becomes "the heading changes by more than 30° in one frame"). Fix measured faults and match references. Never declare that something feels good.
- **Every number is a starting value** with a named place it gets tuned (a test zone, a course, a prototype preset). A number without a tuning place is a guess.
- **A prototype answers one question.** Name the question before building it, and the decision its answer settles.
- **Keep looks apart from difficulty.** A change to how something looks or feels says which balance numbers it must not move, and measures one that would show it (a guard metric, such as hits a second).
- **Model before tuning.** Write the loop, the flow of resources or the space as a model with numbers, then test it in play. A model can be wrong, and play shows where.

## Load by task

- Writing or reviewing a spec, ticket or design doc: [references/specs.md](references/specs.md).
- Planning a prototype, a playtest, or the measures for one: [references/playtesting.md](references/playtesting.md).
- Loops, resources, progression, balance or randomness: [references/systems.md](references/systems.md).
- A level, map, encounter space or blockout: [references/levels.md](references/levels.md), and [references/procgen.md](references/procgen.md) when the layout is generated.
- How actions respond: input forgiveness, feedback, camera, impact and sound: [references/feel.md](references/feel.md).
- How enemies or companions decide and act, or pacing directors: [references/ai.md](references/ai.md).
- Anything with more than one player: [references/coop.md](references/coop.md).
- HUD, menus, onboarding, accessibility or controls: [references/ux.md](references/ux.md).
- A visual target, judging look work, or choosing and licensing assets: [references/art.md](references/art.md).

Design work is done when every rule in each loaded doc that bears on it is in the artefact, with its starting number and tuning place, or marked not applicable with the reason, and every open question is written down for the human with a recommended answer.
