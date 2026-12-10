# #92 Install hints in godot-cli doctor

## Sources (checked 2026-12-11)

- Homebrew (formulae.brew.sh API): cask `godot` 4.7.2 (links `godot` into the brew prefix); no `godot` formula. Formulae `ffmpeg` 9.1, `imagemagick` 7.1.2-37, `gdtoolkit` 4.5.0. No sway formula; Xvfb not used on macOS.
- nixpkgs (`nix eval nixpkgs#<name>.name`): godot_4_7 4.7.2, ffmpeg 9.0.2, imagemagick 7.1.2-36, gdtoolkit_4 4.5.0, xvfb 21.1.25, sway-unwrapped 1.12. The names match #90's flake.nix (branch 90-linux-ci).
- apt (api.ftp-master.debian.org madison, sources.debian.org, Launchpad getPublishedSources): `godot` 3.6 in trixie, 4.6.3 in forky/sid; Ubuntu 4.4.1 questing, 4.6.3 stonking/tenacious. `ffmpeg`, `imagemagick` (7.x from trixie and Ubuntu plucky on; postinst puts `magick` on PATH by update-alternatives), `xvfb`, `sway` all binary packages. gdtoolkit: no Debian or Ubuntu package, so Linux names `pipx install "gdtoolkit==4.*"` (pipx is in apt).

## Decisions

- OS through a `platform` parameter on `doctor(ctx, platform)` and `capabilities(ctx, platform)`; the operation passes `process.platform`. godot-cli's Context has no platform seam, and adding one widens every operation.
- Only a missing Godot fails doctor (GODOT_NOT_FOUND, report as details, install commands in the reason). Too old still reports and passes. The others block only their commands.
- Missing = `Bun.which(GODOT ?? engine.executable, PATH, cwd)` is null; discovery order unchanged.
- gdformat/gdlint carry `install` only when looked up on PATH: an unbuilt dev shell's fix is building it.
- Xvfb/sway: no install on macOS (not used there).
- Not shared through engine-runtime: the overlap with blender-cli is the 2-line `anyOf`, and sharing means editing blender-cli (outside owned files) and widening engine-runtime's entry.
- Tests that run doctor without Godot (disk, operation-contracts via tests/support/doctor-run.ts; slots via a local stub, its imports at the max-dependencies cap; tarball via GODOT stub) now give it a stub Godot.

## Checkpoints

Done: install hints, doctor's install lists and GODOT_NOT_FOUND, tests, README and --help (cfdfe6b; 5f51b09 exports Runtime for fallow). Gate: fmt, lint, typecheck, python, gdscript (in `nix shell nixpkgs#gdtoolkit_4`), fallow (--base merge-base, coverage via reportOnFailure), skills, release, land-test, hooks, tarball and test:tarball pass. test: godot-cli fails only #108's files (engine-claims, memory-claims, editor, gut-shards, scenarios); engine/memory.test.ts and evals grade-resume.test.ts failed once under the full gate's load and pass alone. Next: none (no push/PR per brief). Tried and failed: nothing.
