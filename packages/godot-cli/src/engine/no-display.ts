/**
 * A line of Godot's output saying it opened no window: every display driver failed. X11's own
 * failure is left out, as Godot falls back to Wayland after it.
 */
export const noDisplay =
  /^ERROR: (?:Can't connect to a Wayland display|Could not create window|Unable to create DisplayServer)/mu
