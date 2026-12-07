/**
 * A headless Godot 4.7 run of a probe scene, as its log holds it: the banner, filesystem-scan and
 * editor-layout progress, the probe's own [FK-grip] prints and a warning with its backtrace, then
 * the leaks Godot reports at exit.
 */
export const probeLog = `Godot Engine v4.7.2.stable.official.8d1c1f3a2 - https://godotengine.org
Vulkan 1.4.303 - Forward+ - Using Device #0: NVIDIA - NVIDIA GeForce RTX 4070

[   0% ] first_scan_filesystem | Started Project initialization (5 steps)
[  16% ] first_scan_filesystem | Scanning file structure...
[ DONE ] first_scan_filesystem

[   0% ] loading_editor_layout | Started Loading editor (5 steps)
[ DONE ] loading_editor_layout

[FK-grip] srm12 hand=(0.12, 1.31, -0.04) grip=(0.11, 1.30, -0.05) err=0.014
WARNING: Grip bone missing on srm12, falling back to RightHand
   at: push_warning (core/variant/variant_utility.cpp:1034)
   GDScript backtrace (most recent call first):
       [0] _measure (res://tools/operator_reference.gd:88)
[FK-grip] srm12 thumb=(0.15, 1.33, -0.02) err=0.021
WARNING: ObjectDB instances leaked at exit (run with --verbose for details).
     at: cleanup (core/object/object.cpp:2568)
Leaked instance: GDScriptNativeClass:9223372063... - Node name:
ERROR: 3 resources still in use at exit (run with --verbose for details).
   at: clear (core/io/resource.cpp:799)
`

/** The probe's own lines in probeLog: its prints, and its warning with the lines that place it. */
export const probeLines = [
  '[FK-grip] srm12 hand=(0.12, 1.31, -0.04) grip=(0.11, 1.30, -0.05) err=0.014',
  'WARNING: Grip bone missing on srm12, falling back to RightHand',
  '   at: push_warning (core/variant/variant_utility.cpp:1034)',
  '   GDScript backtrace (most recent call first):',
  '       [0] _measure (res://tools/operator_reference.gd:88)',
  '[FK-grip] srm12 thumb=(0.15, 1.33, -0.02) err=0.021',
]
