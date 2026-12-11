# 132-133-godot-cli-env

Done: #132. copyCommand (src/scenario/copies.ts) gives a drawn copy `--audio-driver Dummy`, before
the run's godotArgs so a user's own --audio-driver wins (Godot keeps the last). Red first:
tests/scenario/no-sound-engine.test.ts failed with `host: ERROR: ... ERR_CANT_OPEN` under
PULSE_SERVER=unix:/nonexistent + empty ALSA_CONFIG_PATH, green after. Probe:
.agents/worklogs/132-133-no-sound.sh. Movies are unaffected: Godot forces Dummy under --write-movie
already. copyCommand is the only scenario launch site. Next: #133, isolate test git from ambient
system/global config in tests/support/pools.ts. Tried and failed: nothing.
