# Keep a verification harness honest

A feature map goes stale the moment the app changes. This pass brings a project's harness (`docs/agents/verify.md` and its feature recipes, from [harness.md](harness.md)) back in line. The unit of rigour is the feature: read every recipe against the source and drive every feature live.

## Outcome

End with one, and say which:

- **clean**: every feature was read and driven, and nothing needs fixing.
- **changed**: one commit of proven fixes to the harness, its recipes or its helpers.
- **blocked**: coverage could not finish, or a proven fix could not land. Say exactly what stopped it.

## Scope

Edit only the harness: `docs/agents/verify.md`, `docs/agents/verify/`, `scripts/verify/`. Leave product code alone. A recipe that describes behaviour the app no longer has is either drift, which you fix in the recipe, or a product regression, which you report and leave out of the commit.

## Pass

1. **Index.** Read `docs/agents/verify.md` and list `docs/agents/verify/`. Fix missing, extra, duplicate and dead entries.
2. **Source reading.** For each recipe, read how the feature works in the source, note drift with `file:line` citations, and write one live recipe. Several features can go to lookup delegates in parallel: one `delegate_task` per feature, fast tier, briefed by the `orchestrator` skill's lookup lines, read-only, returning the feature's summary, its entry points, its drift or "none", and one recipe.
3. **Reconcile.** Every recipe has a summary. Merge overlapping recipes into as few app states as you can. Spot-check cited drift rather than re-proving clean claims. Sweep recent commits for features the map lacks, and name a source path before calling one missing.
4. **Live pass**, even when the source looks clean. One agent drives, following the harness's own launch model. Drive every feature at least once and hold three rules throughout:
   - Run doctor before the first drive, on each fresh session, and after every failed drive. Where doctor cannot see the fault (a wedged screen on a healthy process), reset or relaunch.
   - Evidence captured so far survives every cleanup: check its path, don't assume it.
   - Nothing a drive started outlives the drive's use. Clean up failed attempts whether the session is stuck, exited or shared. On a shared instance, clean the residue, not the instance.

   A doctor failure caused by drift is drift: fix it and retry once, restarting only what the fix invalidated. A feature you cannot reach is unreachable only with the missing prerequisite (auth, entitlement, OS, outside state) and the route you tried. A prerequisite the map omits is drift. Re-drive every harness fix before it lands. Tear down after the last drive.

5. **Sort the findings.** A wrong or missing description is drift: fix it. Working behaviour the harness cannot drive is a harness gap: fix it, with any new helper executable and shown in the harness. Broken behaviour is a product bug: record it for Ben and keep it out of the commit.
6. **Land or stop.** For **changed**, re-read every changed file, then commit. For **clean** or **blocked**, report the outcome and the coverage.
