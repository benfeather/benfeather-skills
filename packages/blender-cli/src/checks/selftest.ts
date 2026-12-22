// The selftest check's arguments and help: python/selftest.py does the work.
import type { CheckArguments } from './arguments.ts'

const notes = `Builds known meshes, breaks them in known ways and asserts the audit flags exactly those breaks;
repairs each and asserts the audit is clean, and that ground_z holds the bottom of a standing box
and the top of a hung one (--pivot top) at z 0. Breaks the audit can only find (a folded face, a
surface through itself, a black or a transparent texture patch, a lopsided box under
--symmetric) must fail exactly their gate and report a location near the break. Then bakes a high
sphere onto a low one and checks the images aren't black, exports and re-imports a GLB (and a
rig crouched by its action, which must measure at rest; a standing and a hung box under each
pivot), checks a rigged GLB's asset leaves out its bones' custom shape, checks repair keeps a
fold's and an open dish's winding and turns an inside-out copy, unfolds a decimated thin plate's folds and crossings to a clean audit (and refuses a tube through the
body), normalizes an import, checks an
unmeasured coplanar_overlaps reads SKIP, reduces a mesh both ways (decimating a shuffled copy in a
second Blender to the same element order), remeshes past QuadriFlow's
short-edge refusal, checks the sheet views and focus sides are named as a turnaround names them, renders a small sheet and a close-up (--focus) sheet. Prints PASS/FAIL per check; exits 1 if any fail.

examples:
  blender-cli selftest
  blender-cli selftest --keep /tmp/blendkit-selftest   # keep the GLB, bakes and sheet`

/** The arguments selftest takes, and what its help says of them. */
export const selftestArguments: CheckArguments = {
  summary: 'Self-test blendkit in this Blender.',
  positionals: [],
  options: [
    { name: '--keep', takes: 'one', metavar: 'DIR', help: 'write outputs to DIR and keep them' },
  ],
  notes,
}
