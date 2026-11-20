import type { Header } from './tscn-headers.ts'

/** Whether the header is a [node] tag. */
export const isNode = (header: Header): boolean => header.kind === 'node'
