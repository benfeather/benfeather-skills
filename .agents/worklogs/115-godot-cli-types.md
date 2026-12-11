# 115-godot-cli-types worklog

On the T3 branch from master b0deed0. Ticket benfeather/benfeather-skills#115.

## Design

- build.ts emits declarations with tsc (TS 7.0.2, `tsconfig.declarations.json`: emitDeclarationOnly into .tmp/declarations, engine-runtime mapped to its source by `paths` so it emits too), then bundles `extension` and `core/staged-definitions` (the two modules the project's godot-cli link re-exports, plain and staged) into dist/*.d.ts with rolldown + rolldown-plugin-dts (`dtsOnly`, `generator: 'oxc'`: it only bundles d.ts input, so no TS API is needed, which TS 7 lacks).
- A pre-resolve plugin points `@benfeather-skills/engine-runtime` at its emitted index.d.ts: the plugin's own resolver otherwise follows node_modules to engine-runtime's .ts source and tries to generate it (TS9010 isolatedDeclarations).

## Progress

- Decision: zod moves to `dependencies` and is external in both the JS bundle and the declarations. Inlining zod's declarations gave 4.5k lines and "CommonJS dts cannot be bundled" warnings for its locales; external keeps one zod, whose types match the runtime. The bundle is ~850 lines, only `zod` imported.
- Decision: rolldown 1.5.0 and rolldown-plugin-dts 0.31.0 pinned in godot-cli's devDependencies, not the root catalog (root package.json is outside the owned files; only godot-cli uses them).
- Test: tarball.test.ts installs typescript and @types/bun at the repo's versions into the scratch project, writes pests-included's strict tsconfig (skipLibCheck off) and a typed extension with a `@ts-expect-error` that only holds if `define` is typed. Red before the build change: TS2305, TS7016, TS7006 (the same as pests-included). Green after: 7/7 in ~7 s.

Done: declarations build + tarball test green. Next: prove on a temp copy of pests-included's #95 worktree (ts_types, ts_lint), then the gate. Tried and failed: inlining zod (above).

- Real case (`115-real-case.sh <copy> [tarball]`, on a lean `git archive` copy of pests-included's #95 HEAD 1f09cda49): on 0.4.0, ts_types exit 1 with 45 errors (30 TS2305, 12 TS7006, 2 TS2571, 1 TS7016) and ts_lint exit 1 with 253 no-unsafe-*; on this branch's tarball, both exit 0 with no errors.
- Gate: the first `nix develop --command bun run check` failed only in tests outside godot-cli (skill-evals grade-resume.test.ts, blender-cli gui-start.test.ts, at load average ~46); both passed alone, and the rerun of the whole gate exited 0.

Done: #115's criteria. Next: the orchestrator lands it. Tried and failed: inlining zod (above).
