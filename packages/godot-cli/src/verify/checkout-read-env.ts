/**
 * The variables a git call that only reads the checkout runs with: no optional lock or index
 * refresh, and the given index (the hook's) in place of the checkout's own.
 */
export const checkoutReadEnv = (index?: string): Readonly<Record<string, string>> => ({
  GIT_OPTIONAL_LOCKS: '0',
  ...(index === undefined ? {} : { GIT_INDEX_FILE: index }),
})
