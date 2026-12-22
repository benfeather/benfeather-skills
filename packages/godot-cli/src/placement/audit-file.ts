// An audit file: the scene the placement audit checks, how it is built, the areas its findings are
// counted by and the tolerances. scene placement-audit reads it.
import { z } from 'zod'

import { captureFileFields, vec3 } from '../scene/capture-file.ts'

const areaName = z.string().min(1)
const area = z.union([
  z.strictObject({
    name: areaName,
    node: z.string().min(1).describe('What is under a node, by its path from the scene root.'),
  }),
  z.strictObject({
    name: areaName,
    box: z.tuple([vec3, vec3]).readonly().describe('What is in a box, by two opposite corners.'),
  }),
])

/** One area findings are counted by: what lies under a node, or in a box. */
export type Area = Readonly<z.infer<typeof area>>

const metres = (value: number, about: string) =>
  z.number().positive().default(value).describe(`${about}; default ${value} m.`)

/** How far apart things may be and still count as touching, in metres. */
export const tolerance = z.strictObject({
  gap: metres(0.05, 'A foot this little above something stands on it'),
  depth: metres(0.03, 'Two props clip when one is deeper than this in the other'),
  touch: metres(0.03, 'Islands of code-built meshes this close are one thing'),
  wide: metres(12, 'A piece wider than this is structure'),
})

/** What an audit file holds. */
export const auditFile = z
  .strictObject({
    $schema: captureFileFields.$schema,
    scene: captureFileFields.scene,
    setup: captureFileFields.setup,
    areas: z.array(area).default([]),
    goto: z
      .string()
      .optional()
      .describe("The game's debug teleport, such as `tp {x} {y} {z}`, filled in for each finding."),
    tolerance: tolerance.prefault({}),
  })
  .refine((file) => new Set(file.areas.map((each) => each.name)).size === file.areas.length, {
    message: 'each area needs a name of its own',
  })

/** An audit file once read. */
export type AuditFile = z.infer<typeof auditFile>
