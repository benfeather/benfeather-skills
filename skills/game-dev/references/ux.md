# UX and accessibility

Showing the player what they need and teaching them to play. Building it in Godot is the `godot` skill's UI doc.

## Information

- **Diegetic or not**: put information in the world where it stays readable under camera movement, and in the HUD or menus where it must persist or be precise. Test what can be missed, covered, off-screen or unreadable. Understanding comes before immersion.
- **What matters most gets more than one channel**: pair colour with a shape, an icon, text or a sound.
- **The HUD starts from the current state** when it opens, not only from later changes, or it shows nothing until the first change.
- **Off-screen threats and objectives** get an edge indicator, or a sound from their position.

## Text and layout

- **Size for the real viewing conditions**, not the editor's point size: check text on a TV at couch distance and on a handheld, at 4.5:1 contrast or better, and offer text scaling. Xbox's guidelines (XAG 101) give the current minimum sizes.
- **Safe areas**: keep essential UI inside the TV safe area and away from screen notches.
- **Localisation**: allow about 30% more length for translations (German), right-to-left scripts and local number formats. Keep functional text out of the art.
- **Touch targets** about 9 mm across.

## Controls

- **Glyphs** follow the controller's physical button positions, separately from their labels. Steam Input can hide which family of controller is connected, so offer an override.
- **Recovery**: the menus always stay reachable, even after a bad rebind.

## Onboarding

Teach one decision in a safe context, then require it, then combine it with others ([levels.md](levels.md)). Watch first-time players do it without coaching ([playtesting.md](playtesting.md)). Help is repeatable, so the player can bring it back, and skippable.

## Accessibility

Include it in the design from the start, and test it in QA rather than retrofitting it. The checklist, as it applies to the game:

- remapping of every action, including on controllers;
- a toggle for every hold, and an alternative for every chord (buttons pressed together) and every mash;
- adjustable deadzones, sensitivity, and X and Y inversion separately;
- subtitles and captions, with speaker names;
- cues that don't rely on colour;
- configurable text and contrast;
- options for camera shake, motion, flashing and haptics;
- difficulty and timing assists;
- alternatives to voice communication.

Use the Game Accessibility Guidelines and the Xbox Accessibility Guidelines as the reference, and test with players who use the features.
