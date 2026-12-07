# 61-protocol-state

Done: protocol 1 on every shared record (src/protocol.ts: `stamped` on write via holdRecord and newOwner; `assertProtocol` on read in readRecord, liveAdmission, readOwner, gameOpen; PROTOCOL_MISMATCH names both protocols and `bun update --latest @benfeather/godot-dev @benfeather/blender-dev`). State at ${XDG_STATE_HOME:-~/.local/state}/engine-runtime or ENGINE_RUNTIME_STATE_DIR. DEV_RUNTIME_* -> ENGINE_RUNTIME_*, GODOT_DEV_SLOTS_DIR -> ENGINE_RUNTIME_STATE_DIR. READMEs updated. `bun run check` exit 0. Next: none. Tried and failed: none.

Decisions:

- JSON that is no object (null, a list) is no record: left to the reader's leniency, not refused (memory-admission test keeps them ignored). An object without `protocol` is refused.
- Game-open record `playing` is now JSON {protocol, pid, identity}; no writer exists in this repo, so the format is documented in engine-runtime's README. Unparseable text (the old "pid identity" form) reads as no game open.
- A refused record is never reaped or taken over (reap and mutex throw before removing).
- `poolsRoot` keeps its name (exported, used widely); only its folder moved.
- Other GODOT_DEV_* settings (SLOTS, SLOT_WAIT, GPU_SLOTS, MEMORY_BUDGET_GB, JOB_DIR) keep their names: the ticket renames only DEV_RUNTIME_* and GODOT_DEV_SLOTS_DIR.
- `protocol` and `stamped` exported from the package index (tests import them there, keeping import counts under 10; a play script's writer needs `protocol`).
- skills/blender named none of the old variables or folders: unchanged.
