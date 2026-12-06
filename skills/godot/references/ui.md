# UI and input

Control layout, focus, themes and the input map. What to show and how to teach it is `game-dev`'s UX.

## Layout

- **Containers own their children's layout.** Size a child with its minimum size and its size flags: `SIZE_EXPAND` claims extra space, `SIZE_FILL` fills the space it's given, and `size_flags_stretch_ratio` sets its share. A container overwrites any position or size you set on a child.
- **Anchors**: `set_anchors_and_offsets_preset` changes both anchors and offsets. Changing the anchors alone keeps the old offsets.
- **Visual motion inside a layout** (4.7): set `offset_transform_enabled`, then `offset_transform_position`, `_scale` or `_rotation`, which pivot on `offset_transform_pivot_ratio` (the centre by default). Layout ignores it, and with `offset_transform_visual_only` (on by default) the input rectangle stays put.
- **Pivots** (4.6+): `pivot_offset_ratio` sets the ordinary transform's pivot as a fraction of the size.
- **Scaling**: set `display/window/stretch/mode` to `canvas_items` for UI that scales with the window. Check at both the smallest and largest target resolutions, and with translated text (`game-dev`'s UX doc gives the expansion).
- **Themes** hold every style. Use a theme type variation rather than per-node overrides, so the look changes in one place.

## Focus

A game that works with a controller needs:

- **initial focus** on the first usable control when a screen opens (`grab_focus()`, after checking the control can take focus);
- **a visible focus style** in the theme;
- **focus confined** to a modal while it's open, and **restored** to the control that opened it when it closes;
- explicit `focus_neighbor_*` wherever the automatic neighbour is wrong.

Turning off a node's `_input` doesn't stop GUI input to its Controls. To block a subtree, set `mouse_filter` and `focus_mode` on it, and restore the old values afterwards.

## Screens

Keep a **screen stack**: pushing a screen hands it input, and popping returns input and focus to the screen below.

## Input

- **Name every input as an action** in the input map, never as a key. Rebinding and controller support then come free. When adding a binding, check that the event isn't already bound to another action, in Project Settings and in the rebinding UI.
- **Gameplay input goes in `_unhandled_input`**, so the UI gets first refusal. Use `is_action_just_pressed` for edges and `is_action_pressed` for holds.
- **Mouse look**: with the mouse captured, use `InputEventMouseMotion.screen_relative`, which isn't scaled by stretch the way `relative` is, and never multiply it by `delta`. A stick's turn rate is a speed, so that one does get multiplied by `delta`.
- **Sticks**: use `Input.get_vector()` with a radial deadzone. Deadzones applied per axis distort the direction.
- **Tests and scenarios** feed events through `Input.parse_input_event()`. Setting an action's state directly isn't the same as an OS-level event.

## Traps

- **`ScrollContainer`** can keep a stale scroll-bar length after its list is rebuilt. Wait a frame, then reset the scroll.
- **Container children** get their transforms from the container, and its sort (4.7) resets them, so a tween on a child's position is undone at the next layout pass. Animate through the offset transform, or tween a child inside it.
