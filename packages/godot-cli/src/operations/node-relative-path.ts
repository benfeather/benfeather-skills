/** A node path without a leading ./ or trailing /, as node headers spell it. */
export const nodeRelativePath = (path: string): string =>
  path.replace(/^\.\//u, '').replace(/\/$/u, '')
