// One field of a .tscn or .tres tag header.

import type { Header } from './tscn-headers.ts'

/** The decoded value of a header's field, or undefined when the header or field is absent. */
export const headerField = (header: Header | undefined, name: string): string | undefined =>
  header?.fields.get(name)?.value
