# 65-move-blender-dev worklog

- Decision: history filter keeps only tools/dev-runtime and tools/blender-dev (per brief), so commits from before a file moved into those folders (from tools/godot-dev, or the blender skill's scripts) are not carried; `--follow` stops at the move into the folder.
- Filter: fresh `git clone --no-local ~/Dotfiles` in /tmp/65-filter, `uvx git-filter-repo --path tools/dev-runtime/ --path tools/blender-dev/ --path-rename tools/:packages/`, then `--replace-text` rewriting a machine hostname in limits.ts' doc comment to 'the Linux workstation' (the replacement file stays in the scratch folder).
- Privacy sweep (.agents/worklogs/65-privacy-sweep.sh <repo> <terms-file> [range]; the terms file, with the hostnames and names, stays outside the repo) after the rewrite: only `token:` (code), "Dotfiles" (README, repo name), 127.0.0.1, fixture@example.invalid, noreply@anthropic.com (Co-Authored-By), one "~/Dotfiles" in a commit message (069d7e4 in the filtered repo), and author identities this repo's history already carries.

Done: filtered history merged (2fe5e97). Next: rename dev-runtime -> engine-runtime, fit both packages to the gate (tsconfig, vitest coverage, fallow boundaries, ruff/basedpyright), bun run check. Tried and failed: none.
