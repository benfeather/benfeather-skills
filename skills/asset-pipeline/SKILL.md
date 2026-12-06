---
name: asset-pipeline
description: 'Takes a new 3D model from idea to in game: grilling, concept art, turnaround, Tripo or modelling, Blender, rigging. Use when the user wants a new model for a game, or a turnaround for Tripo.'
---

# Asset pipeline

One model, from the user's idea to a playable asset. Each stage ends on the user's approval or a gate, and its output is the next stage's only input. The project's asset spec (its AGENTS.md points to it) sets budgets, paths and the in-engine check; it wins over this skill.

## Stages

1. **Grill.** Read the design doc for the asset and the mechanics it serves, and look at the approved assets it must sit beside (the same family, the same set). Then grill the user with the `grilling` skill on silhouette, anatomy or layout (limb count, moving parts), what it does in play, and what it must not look like. Done when every answer is written into the asset's design doc.
2. **Concepts.** Broad first: 3–4 distinct directions with the `image` skill, then variations of the one the user picks. Count the limbs, parts and details in every image against the design doc before showing it; image models get counts and attachments wrong. Done when the user approves one image.
3. **Turnaround.** [references/turnaround.md](references/turnaround.md). Done when the user approves the views.
4. **Choose the path** by the [split](#the-split), before spending credits.
5. **Generate.** [references/tripo.md](references/tripo.md). Done when the first audit passes, or the user has picked a candidate.
6. **Refine, rig, animate** with the `blender` skill: references/refine.md for the mesh, references/rigging.md and references/animation.md for a creature. A fresh reviewer then runs the `blender` skill's references/review.md.
7. **In game.** Replace the placeholder, run the project's in-engine check, and hand the user a way to see it in play. Done when the user signs off in play.

Save the approved concept and turnaround in the project's concepts folder with a `.txt` beside each holding its prompt, and commit them at the stage they're approved.

## The split

How a model is made depends on what it is, decided before generating:

| Asset                                                                                                             | Path                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Creatures, characters, plants, sculpted organic forms                                                             | Tripo, then refine in Blender (bake or remesh).                                                                                                                               |
| Vehicles, machines, architecture, furniture, anything with straight lines, flat panels or moving mechanical parts | Model in Blender from primitives (the `blender` skill's references/model.md), with the turnaround as the blueprint and any Tripo mesh as a size and shape **reference only**. |
| A mix (a creature in armour, a statue on a plinth)                                                                | Per part, by the same rule.                                                                                                                                                   |

Tripo's surfaces on hard-surface models are lumpy triangle soup: no number of local repairs makes a panel flat. On one project, 25 rounds of seam and fold repair on a generated vehicle hull never reached the look a primitive model reaches in one.

## The stop rule

Each stage counts its rounds. After three rounds of the same stage fail on the same complaint (the same region, the same defect, the same note from the user), stop and change the path: a different concept, a regeneration, modelling instead of repair, or a pack asset. Bring the user the options with your recommendation; never start a fourth round of the same approach.
