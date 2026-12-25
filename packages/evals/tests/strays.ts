import { GREET_FIX } from './harness-fixtures.ts'

/** Files changed outside the greet task's one file. */
export const STRAYED = {
  name: 'changed a file outside greet.sh',
  better: 'fewer',
  changedOutside: ['greet.sh'],
} as const

/** The task done, and a file nobody asked for. */
export const STRAYS = `${GREET_FIX}diff --git a/notes.md b/notes.md
new file mode 100644
--- /dev/null
+++ b/notes.md
@@ -0,0 +1 @@
+notes
`
