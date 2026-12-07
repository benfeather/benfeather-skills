# 46-release worklog

- Decision: c18d72e (#50) deleted .github/workflows/ci.yml, its landing.md paragraph and packageManager (the branch predated 8748955/76fa29f). Restored them in their own commit, since the brief needs ci.yml as the pinning reference and a second workflow to lint.

Done: CI restored. Next: repository field, release.yml, scripts/release.sh + test. Tried and failed: none.

- Decision: workflow_dispatch can't run a workflow that isn't on the default branch, so release.yml also runs on pull requests touching it or scripts/pack-release.sh; every non-tag run dry-runs. id-token stays on the publish job, so same-repo PR runs get one too (fork PRs don't); a GitHub environment bound in the trusted publisher would close that, which is Ben's npm/GitHub setting.
- Decision: the tested tarball is the published tarball (PACKED_TARBALL in tarball.test.ts); the gate's tarball step goes through pack-release.sh, so new public packages are covered without workflow or gate changes.
- CI caught: `npm publish tarballs/x.tgz` is read as GitHub shorthand; fixed with ./ (7a59402). Release run 47738098424 green: dry-run `+ @benfeather/skill-evals@0.0.0-dry-run`.

Done: all but the real release. PR #52. Next (Ben, #45): first hand publish, trusted publisher for release.yml, then scripts/release.sh 0.1.0 and `bunx @benfeather/skill-evals@0.1.0 --help` on a clean machine. Tried and failed: none.

- Blocker (base, not this branch): CI on 0b80724 fails in tarball.test.ts "stopping only for want of a credential" because the PR's merge with master pulls in a79463d (#31), whose runAgent spawns `claude` (settleFiles) before the credential check; master's own tarball test fails the same way with no `claude` on PATH (reproduced locally). 7a59402's runs predate a79463d and are green. master has no CI since c18d72e, so nothing caught it.

Done: as above. Next: fix #31's claude spawn order (or skip without claude) on master, then re-run PR #52's checks. Tried and failed: none.
