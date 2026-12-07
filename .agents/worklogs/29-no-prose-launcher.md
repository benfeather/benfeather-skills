# 29-no-prose-launcher worklog

- Decision: the pin is `version=<semver> # scripts/release.sh stamps ...` in skills/no-prose/scripts/evals.sh. release.sh stamps every such tracked line in the release commit, so the tag's skills pin the packages published from that tag; release_test.sh proves the stamp (mode kept, other `version=` lines untouched) and fails the gate when any pin differs from the latest v* tag reachable from HEAD (CI's checkout has fetch-depth 0, so tags are there).
- Decision: the launcher preflights `bunx <pkg> --help` so an unreachable harness exits 127 with `evals: <cause>: <fix>` before the harness starts; the harness's own exit codes pass through otherwise.
- Decision: no-prose step 3 now drives skill-evals (fixture keep rule = pre-registered prune rule, condition folders, run, activation.json audit, scorecard). Its ratchet entry was already gone on master; none added.
- Probe: `bash .agents/worklogs/29-probe-launcher.sh <abs path to evals.sh>` runs it from a scratch repo: --help from a fresh cache, a no-credential run, an unreachable registry.

Done: launcher, stamping, gate check, skill text. Next: `bun run check`, commit. Tried and failed: the first sed stamped every `version=` line in a pin file; the new test caught it.
