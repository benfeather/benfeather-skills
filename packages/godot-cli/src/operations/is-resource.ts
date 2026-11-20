import type { Header } from './tscn-headers.ts'

/** Whether the header is an [ext_resource] tag. */
export const isResource = (header: Header): boolean => header.kind === 'ext_resource'
