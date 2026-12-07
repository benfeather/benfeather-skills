# #63 Install hints in blender-dev doctor

## Sources (checked 2026-12-07)

- Homebrew: `brew info --cask blender` → cask `blender` 5.3.0; `brew info --formula blender` → no formula. No formula or cask for Xvfb (none needed: macOS GUI uses the native display).
- nixpkgs (`nix eval nixpkgs#…`, Nix 2.35.6): `blender` → blender-5.2.3 (aarch64-darwin, *-linux); `xvfb` → xvfb-21.1.25 (`xorg.xvfb` is the same derivation). `nix profile install` warns "deprecated alias for 'add'", so hints use `nix profile add`.
- apt: sources.debian.org/api/src/blender → 5.2.3 in forky/sid, 4.3.2 trixie; Launchpad getPublishedSources blender → resolute (26.04) and stonking (26.10, current stable) 5.0.1, tenacious (27.04, in development) 5.2.3. So `apt install blender` gives < 5.1 on Debian stable and Ubuntu ≤ 26.04 (README says so). Xvfb: binary package `xvfb` (packages.debian.org/sid/xvfb; Launchpad getPublishedBinaries xvfb).

## Decisions

- OS arms through `Session.platform`, blender-dev's existing platform seam (gui.ts uses it), not engine-runtime's test-only `onPlatform`: doctor takes its OS from the session.
- Blender missing (BLENDER_NOT_FOUND) fails doctor; BLENDER_TOO_OLD keeps today's ok report.
- Xvfb (Linux only, needed only by `gui`) is a new `xvfb` line on Linux: its path, or its install commands. Missing Xvfb doesn't fail doctor, so headless use isn't blocked.
- git/systemd-run not hinted: git absent falls back to the loose workspace; systemd-run is reported by `memory.scope` and comes with systemd.

## Checkpoints

Done: install hints (src/install.ts), doctor's `xvfb` line on Linux and BLENDER_NOT_FOUND failure, tests (tests/doctor-install.test.ts, cli.test.ts), --help and README; `bun run check` exit 0, blender-dev coverage 100% on every measure. Next: none (no push/PR per brief). Tried and failed: nothing.
