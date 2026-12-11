// One path a change set lists, and what the checkout holds there on each side.

/** What a checkout holds at a path: a file, a symbolic link, or a submodule (a nested checkout). */
export type EntryKind = 'file' | 'link' | 'submodule'

/** What a path holds on each side of a change; a side that holds nothing there is absent. */
export type Entry = { readonly before?: EntryKind; readonly after?: EntryKind }

/** One path that differs between a change set's two sides. */
export type PathChange = {
  /** The path on the after side: a rename's new path. */
  readonly path: string
  readonly difference: 'added' | 'modified' | 'deleted' | 'renamed'
  /** A rename's old path. */
  readonly from?: string
  readonly entry: Entry
}

/**
 * The entry holding `before` and `after`, leaving out a side that holds nothing.
 * @param before - The state before.
 * @param after - The state after.
 * @returns The entry holding `before` and `after`, leaving out a side that holds nothing.
 */
export function entryOf(before: EntryKind | undefined, after: EntryKind | undefined): Entry {
  return {
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
  }
}
