// The sheet check's arguments and help: python/sheet.py does the work.
import type { CheckArguments, CheckValues } from './arguments.ts'

const notes = `Renders the asset's mesh objects (every mesh outside SRC that isn't a bone's custom shape, or
--objects) headless and tiles the renders into one PNG: one row per mode, one column per view, in
the order given, with 2 px grey gaps. A --reference image (a concept or turnaround) takes the
first row, fitted to the sheet's width and at most two tiles high. Each tile is labelled with its
view (and the first with its mode), and the tile order is printed.

views (camera framing the objects' bounds), named for the subject's own sides as a turnaround
and Tripo name them, for an asset facing -Y with +Z up (as blendkit.normalize leaves it):
  front back left right   orthographic, to match a concept turnaround: left is the subject's own
                          left side (seen from +X, its front toward the tile's left), right its
                          own right (from -X)
  top                     orthographic, front at the bottom of the tile
  3q_front 3q_back        perspective three-quarter views from above: 3q_front the front and its
                          own left (from +X -Y), 3q_back the back and its own right (from -X +Y)
  low                     perspective from below the front, where bake artifacts hide

modes:
  material     the asset's own materials, grey world and a fixed key and rim light
  clay         grey matte everywhere: judge form and shading, not texture
  wireframe    clay with dark wires over it: judge topology and density
  uv           a colour grid on the active UV map: stretching shows as uneven squares
  silhouette   flat black on white: judge the read at a distance

Renders with EEVEE (BLENDER_EEVEE), falling back to Cycles at 16 samples if EEVEE fails. Views
are tiles of width / views px; keep the sheet near 1600 px wide so it stays readable.

close-ups: --focus REGION... renders a sheet around each region after the full one, written beside
OUT as OUT_focus1.png, OUT_focus2.png... (rows modes, columns --views, default front left top
3q_front 3q_back; --focus-only skips the full sheet). A region is
  top-front-left   a named part: sides joined by "-" among left (+X) right (-X) front (-Y) back
                   (+Y) bottom top, the subject's own sides as the views name them, each the
                   outer 35% of the bounds on that side; or centre
  0.5,0.4,0.6      a world point (m): the frame spans 10% of the asset's diagonal either side
  -.2,0,.5,.2,.1,.7  a world box x0,y0,z0,x1,y1,z1 (m)
--focus-from-audit audit.json takes the worst locations of the failing gates in a report
blender-cli audit --json wrote (at most 6 close-ups, the worst of each gate first), named for their gate.
Orthographic views (front, left...) can be hidden behind other parts; the three-quarter and
low views come in close, so look from several. Each close-up's centre is printed.

examples:
  blender-cli sheet crate.blend review.png
  blender-cli sheet robot.glb zoom.png --focus top-front 0.1,-0.3,1.2 --modes clay wireframe
  blender-cli sheet robot.glb zoom.png --focus-from-audit audit.json --focus-only
  blender-cli sheet crate.glb review.png --reference concept.png --views front left 3q_front
  blender-cli sheet crate.blend uv.png --modes uv --views front 3q_front 3q_back --size 1200`

/** The sides a --focus part names, as blendkit.render's SIDES does. */
const sides = ['left', 'right', 'front', 'back', 'bottom', 'top']

/**
 * Whether --focus takes `region`: parts joined by dashes, a point's 3 numbers or a box's 6.
 * @param region - The region.
 * @returns Whether it reads as one.
 */
function isRegion(region: string): boolean {
  const numbers = region.split(',')
  if (numbers.every((part) => part.trim() !== '' && Number.isFinite(Number(part))))
    return numbers.length === 3 || numbers.length === 6
  const parts = region.toLowerCase().split('-')
  return parts.every((part) => part === 'centre' || sides.includes(part))
}

/**
 * Why the sheet can't be rendered as asked: a region that reads as none, or no close-up to show.
 * @param values - The sheet's arguments.
 * @returns The reason, if there is one.
 */
function refuse(values: CheckValues): string | undefined {
  const { focus, focus_from_audit: audit, focus_only: only } = values
  const regions = Array.isArray(focus) ? focus.map(String) : []
  const unknown = regions.find((region) => !isRegion(region))
  if (unknown !== undefined)
    return `--focus takes ${sides.join(', ')} or centre, joined by dashes, or x,y,z or x0,y0,z0,x1,y1,z1, not ${JSON.stringify(unknown)}`
  if (only === true && regions.length === 0 && audit === null)
    return '--focus-only needs --focus or --focus-from-audit'
  return undefined
}

/** The arguments sheet takes, and what its help says of them. */
export const sheetArguments: CheckArguments = {
  summary: 'Render a review sheet of an asset headless.',
  positionals: [
    { name: 'file', help: 'the .blend or model file to render', file: true },
    { name: 'out', help: 'the PNG to write' },
  ],
  options: [
    {
      name: '--reference',
      takes: 'one',
      metavar: 'PNG',
      type: 'file',
      help: 'a concept image for the first row',
    },
    {
      name: '--views',
      takes: 'many',
      metavar: 'VIEW',
      choices: ['front', 'back', 'left', 'right', '3q_front', '3q_back', 'top', 'low'],
      help: 'views, columns left to right (default: all: front back left right 3q_front 3q_back top low; close-ups: front left top 3q_front 3q_back)',
    },
    {
      name: '--modes',
      takes: 'many',
      metavar: 'MODE',
      choices: ['material', 'clay', 'wireframe', 'uv', 'silhouette'],
      fallback: ['material', 'clay', 'wireframe'],
      help: 'modes, rows top to bottom (default: material clay wireframe; all: material clay wireframe uv silhouette)',
    },
    {
      name: '--size',
      takes: 'one',
      metavar: 'PX',
      type: 'whole',
      fallback: 1600,
      help: 'sheet width (default 1600)',
    },
    { name: '--objects', takes: 'many', metavar: 'NAME', help: 'render only these objects' },
    {
      name: '--focus',
      takes: 'many',
      metavar: 'REGION',
      fallback: [],
      help: 'also render a close-up sheet of each region (see close-ups)',
    },
    {
      name: '--focus-from-audit',
      takes: 'one',
      metavar: 'JSON',
      type: 'file',
      help: "also render close-ups of the failing gates' locations in this audit report",
    },
    { name: '--focus-only', takes: 'flag', help: 'render only the close-ups, not the full sheet' },
  ],
  notes,
  refuse,
}
