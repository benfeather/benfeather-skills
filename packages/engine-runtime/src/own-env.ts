/**
 * This process's own environment, live: the one place the runtime and its tools reach for it, so
 * every other module takes an environment as a parameter or asks here.
 * @returns The process's environment object, which writes go through to.
 */
// oxlint-disable-next-line node/no-process-env -- the runtime's one access to its own environment
export const ownEnv = (): NodeJS.ProcessEnv => process.env
