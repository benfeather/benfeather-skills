import { fullOutput, ToolError, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { scriptErrors } from './bare-load.ts'

/** The engine's lines at exit: leaks and allocators it reports whatever the run did. */
const exitNoise =
  /leaked at exit|still in use at exit|PagedAllocator|Orphan StringName|^\s*at: (?:cleanup|clear|~)/u

/**
 * Reports the selected scripts' compiler and checker diagnostics first. Errors outside that
 * selection remain available in the details and lead when they are the only concrete cause.
 * @param result - The result.
 * @param note - The note.
 * @param scripts - The scripts.
 * @returns The tool error.
 */
export function typesFailed(
  result: Readonly<ProcessResult>,
  note: string,
  scripts: readonly string[],
): ToolError {
  const output = fullOutput(result)
  const selected = new Set(scripts)
  const resourcePaths = new Set(scripts.map((path) => `res://${path}`))
  const lines = output.split('\n').map((line) => line.trimEnd())
  const located = scriptErrors(output)
  const [checked, dependencies] = located.reduce<[string[], string[]]>(
    (groups, error) => {
      const path = /^(.+?):\d+: /u.exec(error)?.[1]
      groups[path !== undefined && selected.has(path) ? 0 : 1].push(error)
      return groups
    },
    [[], []],
  )
  const mistyped = lines.filter((line) => {
    const path = /^Mistyped const: (res:\/\/.+?): /u.exec(line)?.[1]
    return path !== undefined && resourcePaths.has(path)
  })
  const failedPrefix = 'Failed to compile: '
  const failed = lines.filter(
    (line) => line.startsWith(failedPrefix) && resourcePaths.has(line.slice(failedPrefix.length)),
  )
  const direct = [...checked, ...mistyped]
  const errors = [...new Set([...(direct.length > 0 ? direct : dependencies), ...failed])]
  const summary =
    errors.length === 0
      ? 'Scripts failed compilation'
      : `${errors.length} script error${errors.length === 1 ? '' : 's'}: ${errors.join('; ')}`
  return new ToolError('TYPES_FAILED', summary.replace(/\.?$/u, '.') + note, {
    ...(errors.length > 0 ? { errors } : {}),
    ...(direct.length > 0 && dependencies.length > 0 ? { dependencyErrors: dependencies } : {}),
    ...(direct.length === 0 && dependencies.length === 0
      ? { output: lines.filter((line) => !exitNoise.test(line)).join('\n') }
      : {}),
    exitCode: result.exitCode,
    log: result.log,
  })
}
