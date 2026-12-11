import type { Environment } from './visuals.ts'

// Names the display render run gives its command, so a run inside it can tell that display from
// a desktop's DISPLAY inherited from the agent's shell.
const marker = 'GODOT_CLI_DISPLAY'

/**
 * The environment with its DISPLAY marked as one render run provides.
 * @param env - The environment it runs under.
 * @returns The environment with its DISPLAY marked as one render run provides.
 */
export function markProvidedDisplay(env: Environment): Environment {
  return { ...env, [marker]: env['DISPLAY'] }
}

/**
 * Whether the environment's DISPLAY is one render run provides, rather than a desktop's.
 * @param env - The environment it runs under.
 * @returns Whether the environment's DISPLAY is one render run provides, rather than a desktop's.
 */
export function onProvidedDisplay(env: Environment): boolean {
  const display = env['DISPLAY'] ?? ''
  return display !== '' && env[marker] === display
}
