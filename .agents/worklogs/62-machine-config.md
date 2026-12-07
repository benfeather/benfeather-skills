# 62-machine-config

Done: engine-runtime reads machine limits from `${XDG_CONFIG_HOME:-~/.config}/engine-runtime/config.json` (src/machine-config.ts, zod-checked), ENGINE_RUNTIME_* variables override it; pools sized through `PoolPlace.limits`; blender-dev no longer reads godot-dev.json; both suites 100%. Docs: engine-runtime README gains a Machine config section (keys, variables, defaults, errors); blender-dev README, `--help` and skills/blender describe the file and its variables. Next: `bun run check` on the final commit. Tried and failed: first gate failed on fallow's private-type-leak (a local `Env` in machine-config.ts); fixed by importing admission-types' `Env`.

Decisions:

- Machine limits in the config (key / variable): `slots` / `ENGINE_RUNTIME_SLOTS` (was GODOT_DEV_SLOTS), `gpuSlots` / `ENGINE_RUNTIME_GPU_SLOTS` (was GODOT_DEV_GPU_SLOTS), `memoryBudgetGB` / `ENGINE_RUNTIME_MEMORY_BUDGET_GB` (was GODOT_DEV_MEMORY_BUDGET_GB). Clean break, no fallback.
- Not machine limits, so unchanged: `GODOT_DEV_SLOT_WAIT` (a launch's patience, set per run; job workers set it to Infinity for their children) and `GODOT_DEV_JOB_DIR` (plumbing the tools set for their children). BLENDER_DEV_* memory settings stay blender-dev's (per-engine claims, not the machine's).
- Tool-level pool size removed: `SizeSetting`, `Caller.slots` and `repositoryPool`'s `configured` argument are gone; the pool's size is the machine's `slots` limit, else half the cores. blenderCaller loses its unused `ws` parameter.
- `PoolPlace` carries resolved `limits` instead of `env`: resolved once at the edge (`here()` from ownEnv, admission-step from the caller's env).
- The config file's path comes from this process's XDG_CONFIG_HOME (like poolsRoot), not the caller's env object, so a caller env without it never reaches ~/.config. Tests isolate XDG_CONFIG_HOME per test.
- A blank variable sets nothing. An invalid variable now fails INVALID_ARGUMENT for every limit (GODOT_DEV_SLOTS used to be silently ignored). Unknown keys, non-JSON and non-object files fail naming the file (and key). Errors are refusals (refused/heldBy/instead), dropping the old `legacy` fields.
- The defaults' sources name how to set them ("slots in the engine-runtime config, or ENGINE_RUNTIME_SLOTS").
- skills/godot still names `GODOT_DEV_GPU_SLOTS`: it describes godot-dev, which still lives in Dotfiles and reads its own names until it moves here (M3); left unchanged.
