import { join } from 'node:path'

/** The harness fixtures this package ships: task fixtures and conditions. */
const FIXTURES = join(import.meta.dirname, '../fixtures')

/** Task fixtures, one folder each. */
export const TASKS = join(FIXTURES, 'tasks')

/** Conditions, one folder each. */
export const CONDITIONS = join(FIXTURES, 'conditions')
