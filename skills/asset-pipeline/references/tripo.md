# Tripo

Generating the model from the approved turnaround, through the Tripo Studio MCP (the `tripo_*` tools). Load the `tripo-studio-mcp` skill before the first call: it is Tripo's own contract for uploads, idempotency keys, task polling and recovery, export, and credit rules. This file holds only what it doesn't say about game assets.

The tools sign in to the user's Tripo Studio account. When they are missing or refuse for sign-in, ask the user to authorize `tripo` in the harness (`/mcp` in Claude Code, `codex mcp login tripo`, `opencode mcp auth tripo`), then carry on.

## Credits

Every generation, segmentation, rig and motion is paid, and the tools can't see the balance. Before each paid call, including a re-roll and each candidate, give the user its reference estimate from the `tripo-studio-mcp` skill's references/credit-rules.md and get a yes. A call refused for credits or plan: stop and tell the user. When the user prefers to generate in Tripo Studio in the browser, hand them the views and the settings below, and wait for the file.

## Settings

- **Multiview**: `tripo_multiview_to_model`, each view uploaded and passed in the slot named for it (`front`, `left`, `back`, `right`; front required), each side view facing as turnaround.md's views say. `tripo_image_to_model` and `tripo_text_to_model` only when the user skips the turnaround.
- **Family**: HD (`family: "hd"`, dense triangles) for anything refined by baking. Smart Mesh (P1, P2), a `face_limit` or `quad` only for simple shapes; otherwise take the dense mesh and reduce it in Blender, which keeps the bake source.
- **Candidates**: each call makes one model. For a hard shape, run two or more, each its own paid task with its own `idempotency_key`, one after another within the plan's task slots; pick by the first audit, not the preview alone.
- **Parts**: for parts that must move or come apart (wings, blades, a jaw, doors), generate with parts (`generate_parts`, HD, untextured) or run `tripo_segment_model`, so they arrive separate.
- **Rigging and motion**: `tripo_rig_model` with the subject's `topology`, then `tripo_retarget_model` or `tripo_text_to_motion` for clips. Tripo's rigs need the repair the `blender` skill's references/rigging.md lists.

## Tasks and files

Each call returns a task: poll it to success, then deliver the model by the `tripo-studio-mcp` skill (references/delivery.md: the asset's native file, or an export for another format or baked clips) into the path the project's asset spec names. Write each task's tool, `idempotency_key` and task ID into the `.txt` beside the turnaround as you submit, so an agent that resumes recovers the task by its key (references/recovery.md) rather than paying for it again.

## The first audit

Import the result and, before any cleanup, check its **orientation**: render its four sides, `blender-dev sheet <model> <png> --views front back left right --modes material --reference <front view>`. The tile that shows the turnaround's front gives the model's forward axis for `blendkit.normalize`: `front` -Y, `back` +Y, `left` +X, `right` -X (the axis each tile looks from). Read it from the render each time: Tripo's models usually face +X, but not always. The opposite tile must show the turnaround's back. A model back to front, with its sides swapped, means a side view went in mirrored: fix it by turnaround.md and regenerate, or, for a subject symmetric left to right, take the forward axis the render shows.

Then run the `blender` skill's references/refine.md first audit against the turnaround: silhouette, part count, fused parts, baked lighting. Report a model wrong at the source with what to change in the turnaround or the settings, rather than repairing it. Give the user the audit results and a recommendation to refine or regenerate with named changes. Include the audit sheet where the `blender` skill's visual review rules (references/verify.md) permit it.
