import type { Header } from './headers.ts'

/** Whether the node header instances a scene, or holds a placeholder for one. */
export const isBranch = (header: Header): boolean =>
  header.fields.has('instance') || header.fields.has('instance_placeholder')
