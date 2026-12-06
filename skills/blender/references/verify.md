# Verify

How an asset is checked, when work stops, and what the report holds. Agents judge their own renders badly: in the research, agents that claimed their render matched were wrong as often as agents that never looked, and image judges picked the intact mesh only 40% of the time (VibePrevisBench, cross-model VLM judge study). So every measurable property is a **gate**, a number checked by a script, and the eye is kept for what numbers can't see.

## Gates

`blender-dev audit` measures a `.glb` (or a `.blend` while building) against every gate: geometry, defects, transforms, UVs, materials and skins. Its `--help` lists each gate and threshold. A SKIP is unchecked, never passed. Pass it the brief's budget, texel density and texture size, the pivot rather than skipping `ground_z`, and `--json <file>` to keep the report. It holds the pivot's side at z 0; check the origin's x and y against the brief. A build script audits its export with `blendkit.export.audit_glb(path)`.

A gate the brief overrides (an open card, a deliberate overlap) is passed to `--skip` and named in the report with its reason.

## Visual review

Read the project's review rules before rendering or critiquing. They govern every sheet and visual check in this skill. When the project reserves visual judgment for the human, run the measured gates and hand off by its review procedure. Skip agent critique and any review renders the project forbids. Produce explicitly requested image deliverables where the project permits them.

## The review sheet

`blender-dev sheet` renders each view in several modes, each showing different defects:

| Mode       | Shows                                      |
| ---------- | ------------------------------------------ |
| clay       | form, lumps, proportions, smoothing faults |
| silhouette | how the shape reads at a distance          |
| wireframe  | density, triangle soup, wasted faces       |
| UV checker | stretching, seams, texel density jumps     |
| material   | the look, baked shadows, texture smears    |

Pass `--reference` with the concept turnaround: on a model facing -Y, the sheet names its views for the subject's own sides as the turnaround does (`left` shows its own left). Pass `--focus` or `--focus-from-audit <audit.json>` for close-ups. Check a close-up from more than one view, since an orthographic view can be blocked by another part. Render one sheet per finished stage, not per change; each render answers a question you can name.

## The critique

When the project permits agent critique, write down what you see **before** rereading the brief or the concept's description, then compare. Go through this list:

1. **Silhouette and proportions** against the concept, view by view. Note each mismatch as a measurement ("the head 12% too tall", "the leg 3 cm too thin"). An outline that matches is a check, never the goal: a model can match its outline and still look undesigned.
2. **Surfaces**: lumps on flat or smooth faces, melted or soft detail, faceting on curves, black smoothing gradients.
3. **Detail at game distance**: small features the concept shows, still readable at the asset's on-screen size.
4. **Parts**: floating, intersecting or fused pieces; holes; invented sides that don't match the concept's back.
5. **Texture**: baked-in shadows, smears, seams, stretching on the checker, colours off the project's palette.
6. **The project's own look list**, if its spec or art direction has one.

## Finish

Work stops in one of three ways:

- **Done**: every gate passes on the exported `.glb`, not the `.blend` (the export is what ships, and the two differ), the project's visual review requirement is satisfied (report human review as pending until it happens), the export passes `blender-dev export-check`, and the project's in-engine check, if its spec names one, has run.
- **Stuck**: the same defect survives 3 fix attempts, each one different, or the budget can't be met without losing the silhouette. Attempts count across agents: each one goes in the task's checkpoint as `Attempt <n> on <defect>: <what changed>, <verdict>`, and a fresh agent continues the count rather than starting at 1. Stop and report the defect with its measurements and what each attempt did; the next move is a different path (remodel the part, regenerate, a pack asset), chosen by whoever briefed you.
- **Wrong at the source**: refine.md's first audit finds the model unusable. Stop before anything destructive.

## Report

- **Files**: each one written (build script, `.blend`, export, textures), with its path.
- **Sheets**: paths to any sheets produced. When the human owns review, give the project's viewing steps and review status.
- **Gates**: each gate's number against its target, and every gate that wasn't checked, with the reason.
- **Deviations**: what still differs from the concept, measured.
- **Decisions**: each judgement call, with why, and each default used in place of a missing spec value.
- **Next**: for a stop, what would unblock it, such as regenerating with particular Tripo settings, a better concept, or a different budget.
