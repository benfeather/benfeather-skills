# Persistence

Saves, settings and user data.

## Where

- **Write saves under `user://`**, never `res://`, which is read-only in an export. `user://` resolves per platform from the project's name. Decide `application/config/use_custom_user_dir` and the name before release, because changing either later moves every player's saves.
- **Settings** go in a `ConfigFile` (`user://settings.cfg`), separate from game saves. Check each value's type when reading it.

## What

- **Save data, never nodes.** Store stable IDs (content IDs, seeds, positions), and rebuild the nodes when loading. A saved Object, a `NodePath` into a live tree, or a resource path that may move all break.
- **Version the schema.** Every save records its version. Loading migrates step by step, version by version, and rejects a newer version than the game knows with a clear message. Keep a corpus of real saves from each released version and test the whole migration chain against it.
- **Validate on load.** Check ranges, finite numbers, known content IDs and references before building anything from the data. `str_to_var`, `ConfigFile` and `bytes_to_var_with_objects` build objects from `Object(...)` text, which can carry a script that runs. Read files a player could share (saves, mods) with `JSON` or `bytes_to_var`.
- **Format**: JSON (`JSON.stringify`, `JSON.parse_string`) reads numbers back as floats, so convert IDs and counts back to `int` on load and test 64-bit values. Binary (`FileAccess.store_var` without objects) is compact and keeps types.

## Writing safely

Write to a temporary file in the same folder, then rename it over the old one (`DirAccess.rename_absolute`). Keep the previous save as a backup, check that each rename succeeded, and keep a small ring of autosaves. A checksum catches corruption, which isn't the same as stopping tampering. Tell the player when a save or load fails.
