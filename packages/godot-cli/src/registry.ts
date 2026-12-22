// The built-in operations: each module defines its own as it loads.

/**
 * Loads every built-in operation into the registry; once they are loaded, it loads nothing more.
 * @returns Once every operation is defined.
 */
export async function loadOperations(): Promise<void> {
  await Promise.all([
    import('./checks/bare-load.ts'),
    import('./checks/scripts.ts'),
    import('./checks/checks.ts'),
    import('./format/format.ts'),
    import('./engine/godot.ts'),
    import('./engine/import-operation.ts'),
    import('./checks/type-check.ts'),
    import('./game-tests/gate-tests.ts'),
    import('./engine/run.ts'),
    import('./format/outline.ts'),
    import('./assets/move.ts'),
    import('./engine/visuals.ts'),
    import('./scenario/scenarios.ts'),
    import('./scenario/list.ts'),
    import('./scenario/register.ts'),
    import('./scenario/affected.ts'),
    import('./setup/doctor.ts'),
    import('./editor/processes.ts'),
    import('./setup/setup.ts'),
    import('./setup/checkout.ts'),
    import('./editor/operations.ts'),
    import('./engine/runs.ts'),
    import('./engine/seed-sweep.ts'),
    import('./jobs/jobs.ts'),
    import('./jobs/start.ts'),
    import('./jobs/evidence.ts'),
    import('./setup/hooks.ts'),
    import('./mcp/mcp.ts'),
    import('./mcp/call.ts'),
    import('./mcp/scripts.ts'),
    import('./builds/worktrees.ts'),
    import('./builds/builds.ts'),
    import('./verify/verification.ts'),
    import('./mcp/addon.ts'),
    import('./scene/scene.ts'),
    import('./scene/movie.ts'),
    import('./scene/trace.ts'),
    import('./scene/views.ts'),
    import('./scene/walk.ts'),
    import('./image/crop-operation.ts'),
    import('./image/numbers.ts'),
    import('./scene/rig.ts'),
    import('./placement/audit.ts'),
    import('./placement/compare.ts'),
  ])
}
