/**
 * A line of Godot's output saying a display driver failed: Wayland's, a window that never came up,
 * or the last, that all of them failed. X11's own failure is left out, as Godot falls back to
 * Wayland after it.
 */
export const noDisplay =
  /^ERROR: (?:Can't connect to a Wayland display|Could not create window|Unable to create DisplayServer)/mu

/** A line of Godot's output saying the display it was given failed: noDisplay's, or X11's own. */
export const displayFailure = new RegExp(
  `^ERROR: X11 Display is not available|${noDisplay.source}`,
  'mu',
)
