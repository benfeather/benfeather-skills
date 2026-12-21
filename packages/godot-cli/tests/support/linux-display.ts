// withDisplay as Linux runs it, on any OS: the tests put stand-ins for its display servers on PATH.
import { withDisplay, type DisplayOptions } from '../../src/engine/private-display.ts'
import type { Environment } from '../../src/engine/visuals.ts'
import { onPlatform } from './platform.ts'

/**
 * withDisplay with its Linux arm, whichever OS the test runs on.
 * @param options - Its options.
 * @param action - The action.
 * @returns What the action returns.
 */
export const withLinuxDisplay = <T>(
  options: DisplayOptions,
  action: (env: Environment) => Promise<T>,
): Promise<T> => onPlatform('linux', () => withDisplay(options, action))
