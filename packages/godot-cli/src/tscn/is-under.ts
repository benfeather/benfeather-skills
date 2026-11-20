/** Whether the node path is `base` or lies below it. */
export const isUnder = (path: string, base: string): boolean =>
  path === base || path.startsWith(base + '/')
