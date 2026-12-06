# Turnaround

The views a generator and a Blender agent build from. Every inconsistency between views becomes a defect in the model, or a guess.

## The views

- **One image per view**, never a sheet: a generator reads a sheet as one object. Front, left, back, plus right when the sides differ. A top view for vehicles and flat-lying creatures.
- **Each side view named for the subject's own side**, as Tripo's slots read them. `left` shows the subject's own left side, its front toward the image's left; `right` its own right side, its front toward the image's right; `back` its back, its own left on the image's left. So the left view brings nearest the camera what the front view shows on the image's right. Image models often draw a side view facing the wrong way: mirror it (`magick in.png -flop out.png`) when the subject is symmetric left to right, and redraw it when it isn't, since a mirrored right side is not the left.
- **Orthographic and head-on**: no perspective, no three-quarter angle, the camera at the asset's mid-height. Name each view by what faces the camera ("Front: the lens, head-on"; "Left: the subject's own left side, its front toward the image's left").
- **Flat, even light on plain white**, no cast shadows, no floor, no props. Baked shadows end up in the texture.
- **The same asset in every view**: the same proportions, part positions and details. Generate the front first, then each other view as an edit of it with the front as the reference, and say what must not change.
- **The same scale and framing**: the asset fills the same height in every image.

## Branching subjects

Trees, bushes, antlers, coral: the front fans every branch sideways, side views edited from it copy the fan, and Tripo builds the branches in one plane (one tree's crown came out 17 times wider than deep). Draw the depth into the views:

- **The front**: some branches foreshortened toward the viewer and some away, short and overlapping, their tips nearer or farther than their bases.
- **Each side view**: the same branches turned a quarter turn, so the ones the front fans sideways are end-on and short, and the ones it foreshortens spread across the image. Say so in the edit prompt, naming two or three branches and where each goes.
- **Check**: each side view's branches differ from the front's, and the crown is about as wide in them as in the front, unless the design doc makes it flatter.

## The pose

A pose that keeps parts apart saves a rebuild in Blender.

- **Creatures and characters**: an A-pose or T-pose; limbs clear of the body and of each other; fingers, claws and toes spread; mouth closed unless the jaw must open; wings and tails extended clear of the body; weapons held away from the body.
- **Moving parts** (doors, ramps, engines, triggers, lids): closed or at rest, with a visible gap at each joint.

## Check

Before showing the user, lay the views side by side and compare, view by view: limb and part counts, where each part attaches, the heights of key features, the details of each side, and which way each side view faces. Fix each mismatch with an edit, not a fresh image. The views are done when the user approves them, and nothing differs between them but the angle.
