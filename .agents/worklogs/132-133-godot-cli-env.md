# 132-133-godot-cli-env

Done: #132. copyCommand (src/scenario/copies.ts) gives a drawn copy `--audio-driver Dummy`, before
the run's godotArgs so a user's own --audio-driver wins (Godot keeps the last). Red first:
tests/scenario/no-sound-engine.test.ts failed with `host: ERROR: ... ERR_CANT_OPEN` under
PULSE_SERVER=unix:/nonexistent + empty ALSA_CONFIG_PATH, green after. Probe:
.agents/worklogs/132-133-no-sound.sh. Movies are unaffected: Godot forces Dummy under --write-movie
already. copyCommand is the only scenario launch site. Next: #133, isolate test git from ambient
system/global config in tests/support/pools.ts. Tried and failed: nothing.

Done: #133. godot-cli's vitest.config.ts sets GIT_CONFIG_NOSYSTEM=1, GIT_CONFIG_GLOBAL=/dev/null,
GIT_CONFIG_PARAMETERS='' and GIT_CONFIG_COUNT=0 in test.env. Decision: test.env, not
tests/support/pools.ts, because Bun's spawn/spawnSync with no `env` passes the process's starting
environment, not process.env as a setup file changed it; test.env is in each fork's starting
environment. ~20 test spawns pass no env (.agents/worklogs/132-133/spawns-without-env.py lists them).
Red: .agents/worklogs/132-133-hostile-git.sh (hostile.gitconfig as system and global config) failed
1023 tests on the base; with pools.ts-only isolation 2 (worktree add's CRLF, merge.ff=only); with
test.env, 0 bar load flakes (editor.test.ts timed out at load 42, passed alone). CI needs no
safe.directory: checkout and tests run as one user. #93's LFS cases set the filter in their own repo
(lfs-fixture.ts, worktrees.test.ts), whose redundant per-test GIT_CONFIG override is gone.
Next: the full gate. Tried and failed: the isolation in pools.ts alone (see above).

Done: the gate. `GODOT_CLI_ENGINE_TESTS=required nix develop --command bun run check` exited 1 twice,
both times only on blender-cli tests/gui-start.test.ts 'says so when its log is gone' (60 s timeout
at load ~20-35; #137's known flake; mechanism commented on #137). Every other step passed:
fmt, lint, typecheck, python, gdscript, each package's test (godot-cli 318 files fully covered), and,
run by hand after it, fallow, skills, release, land-test, hooks, tarball. blender-cli's test step
alone passed. Next: nothing; land. Tried and failed: nothing further.
