// What an admission is nested in: the root caller whose settings it shares, and the admission
// record that covers part of what it asks, given explicitly (`inside`) or, at a process's root, by
// the variable its parent process handed down.

import { liveAdmission, type AdmissionRecord } from './admission-record.ts'
import type { Admission, Caller, Engine } from './admission-types.ts'
import { refusalError } from './refusal.ts'

/** A run's place: its root caller, and the live admission it runs inside, if any. */
export type Scope = Readonly<{ caller: Caller; parent: AdmissionRecord | undefined }>

/**
 * An admission this process granted: its scope's caller, its record, the engines its run declared,
 * and whether it is held.
 */
export type GrantedEntry = Readonly<{
  caller: Caller
  record: AdmissionRecord
  engines: readonly Engine[]
  held: () => boolean
}>

const granted = new WeakMap<Admission | Caller, GrantedEntry>()

/** Remembers `admission` as granted, so a run nested in it finds its caller and what it covers. */
export function rememberAdmission(admission: Admission, entry: GrantedEntry): void {
  granted.set(admission, entry)
}

/**
 * The entry of `admission`, held now.
 *
 * @throws ToolError INVALID_ARGUMENT for an admission already released, or not one admit gave.
 */
export function heldEntry(admission: Admission): GrantedEntry {
  const entry = granted.get(admission)
  if (entry === undefined) throw outside('an admission that admit did not give')
  if (!entry.held()) throw outside('an admission whose launch has ended')
  return entry
}

/**
 * The scope of a run `inside` an admission this process granted, or a root caller: the live
 * admission its environment names (a process started inside one) covers what it can.
 *
 * @throws ToolError INVALID_ARGUMENT for an admission already released, or not one admit gave.
 */
export function scopeOf(inside: Admission | Caller): Scope {
  if (!('machine' in inside)) {
    const entry = heldEntry(inside)
    return { caller: entry.caller, parent: entry.record }
  }
  return { caller: inside, parent: liveAdmission(inside.machine.pools, inside.env) }
}

/** The refusal of a run nested in something that holds nothing. */
function outside(what: string) {
  const instead = 'Admit it inside the admission its launch was given, while that launch runs.'
  return refusalError(
    'INVALID_ARGUMENT',
    `A run was nested in ${what}, which holds no grants. ${instead}`,
    { refused: `a run inside ${what}`, heldBy: [], instead },
  )
}
