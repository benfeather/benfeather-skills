# Placement audit

`godot-cli scene placement-audit` builds a scene and finds the props that float over what is under them and the pairs that clip into each other. Run it after placing props, by hand or by a procedural placer: a screenshot rarely shows either fault. Its `--help` lists the flags, the report and the audit file's fields.

```json
{
  "scene": "res://levels/town.tscn",
  "setup": "res://tools/audit_hook.gd",
  "areas": [{ "name": "market", "node": "Districts/Market" }],
  "goto": "tp {x} {y} {z}"
}
```

Only `scene` is required. A scene that needs building or dressing gives `setup`, the hook of [captures.md](captures.md), which awaits its placers. The hook takes its seed from `OS.get_environment("GODOT_CLI_SEED")`. Audit several seeds with one run each: a layout fault rarely shows in every seed.

## Fix a finding

1. Audit before the change: `scene placement-audit audit.json --seed 3 --out .tmp/audit/before`.
2. **Fix the placer, not the piece.** A floating or clipping prop comes from a wrong height, a missing ray to the ground or a missing spacing rule, and the fix clears every piece it placed. Never mark a piece to silence its finding.
3. Audit again into another folder, then compare: `scene placement-audit compare .tmp/audit/before/report.json .tmp/audit/after/report.json`. The fix is done when it has no new findings.

## Mounts

A mark says how a piece is meant to sit. Give one only where that is the design: a lamp that really hangs, a wall that really is structure. It is a node group, set in the scene or by the code that places the node (`lamp.add_to_group(&"placement:hung")`), and the node's descendants inherit it until one has its own.

| Group                 | Floating check | Clipping check | Holds others up | For                                             |
| --------------------- | -------------- | -------------- | --------------- | ----------------------------------------------- |
| none                  | yes            | yes            | yes             | props                                           |
| `placement:hung`      | no             | yes            | yes             | lamps, signs, wall fittings, vines              |
| `placement:contact`   | yes            | no             | yes             | piles, planting, litter, rock set in the ground |
| `placement:structure` | no             | no             | yes             | walls, floors, shells                           |
| `placement:ground`    | no             | no             | yes             | terrain: a foot under it is buried, so held     |
| `placement:water`     | no             | no             | no              | a water surface: a foot under it is held        |
| `placement:attached`  | no             | no             | yes             | a part audited through its body                 |
| `placement:unseen`    | no             | no             | no              | grass blades, light shafts, haze cards          |

`placement:none` makes a node under a marked one a plain prop again. A piece wider than 12 m, a GridMap's cells and a CSG shape are structure without a mark. Mark a terrain's physics body as ground too when the terrain draws no mesh node.

## Limits

- A prop's collider in a separate body supports it, even where its mesh floats over that collider.
- Thin tubes (rails, lounger frames) rarely show clipping.
- An open single-sided shell supports nothing behind its back faces.
- The parts of one imported model never clip each other, unless the model is wider than 12 m.
- A skinned mesh is audited in its rest pose.
