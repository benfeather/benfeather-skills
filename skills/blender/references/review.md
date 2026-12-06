# Review

Independently checking an asset someone else built. You change nothing: no build script, `.blend` or export is edited, and anything you render goes to a scratch folder.

The builder's report and reasoning stay out of your view: read the brief, the concept, the project's spec and the files themselves, never the builder's claims about them. You make your own evidence.

## Steps

1. **Read** the brief, the project's asset spec, and the art direction it links. Steps 3 and 4 follow [verify.md's visual review rules](verify.md#visual-review).
2. **Measure**: run `blender-dev audit` on the exported `.glb`, with the brief's budget, texel density and texture size (and `--symmetric` for a mirrored asset) and `--json` into your scratch folder, and `blender-dev export-check` on the same file.
3. **Look**: render your own sheet of the exported `.glb` with `blender-dev sheet --reference <concept>`, and close-ups of every failing gate with `--focus-from-audit <audit.json>`. Use `--focus` for anything on the sheet that needs a closer look, rather than writing your own crop script.
4. **Critique** the sheet by verify.md's list, writing what you see before comparing it to the concept. Every mismatch is a measurement or a located defect ("the lid's front edge is lumpy across its middle third", "the left leg is 4 cm short of the concept's"), never "looks off".
5. **Check the build script's rerun**, when the brief asks: run it twice into scratch outputs, and compare counts.

## Verdict

- **Pass**: every gate passes and any agent critique the project calls for finds nothing a player would notice at the asset's game distance. If the human owns visual judgment, report the measured verdict and the status of human review.
- **Fail**: the list of defects, each with its measurement or location, and the gate or critique item it breaks, worst first. The list goes to a fresh builder; write it so they can act without asking.

Report the verdict, defects, audit numbers and paths to any sheets produced.
