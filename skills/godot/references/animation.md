# Animation

Animation players and trees, tweens, skeletons and IK. Importing and retargeting clips is in [assets.md](assets.md). Motion is judged from traces, never stills ([verify.md](verify.md)).

## Choosing the source

**Pick clips that are already right.** A clip whose holds, contacts or poses are correct beats a procedural layer that corrects a wrong one. In pests-included, a procedural hold fit turned pistols out of the hands on another body, hand-keyed finger poses missed the grip, and each round of correction constraints made the next fault. If a clip needs more than a cosmetic layer, it's the wrong clip.

## AnimationPlayer and AnimationTree

- `AnimationTree` builds on `AnimationMixer`. Set its `anim_player` and turn on `active`. Once a tree drives a player, don't call `play()` on that player for the same tracks.
- **Parameters** are strings that follow the tree's structure (`parameters/locomotion/blend_position`). Read them from the tree's property list rather than guessing, and keep their names in constants.
- **State machine**: `playback.travel(&"state")` follows transitions, while `start()` jumps straight there. Fire a OneShot with `ONE_SHOT_REQUEST_FIRE`.
- **Root motion**: set the tree's `root_motion_track`, then each frame apply `get_root_motion_position()` and `get_root_motion_rotation()` to the body. The animation doesn't move the body itself.
- **Method tracks** call a method on the keyed node. To emit a signal at a frame, key a method that emits it. Test it in the running game, not the editor preview.

## Tweens

- `create_tween()` on a node binds the tween to that node. It pauses when the node leaves the tree and dies when the node is freed. A tween that must outlive its node uses `get_tree().create_tween()`.
- Use `.set_trans()` and `.set_ease()` to set the feel. Kill a running tween before starting another on the same property, or the two fight.

## Skeletons and IK

- **4.6+ IK nodes** are skeleton modifiers: `TwoBoneIK3D`, `FABRIK3D`, `CCDIK3D`, `SplineIK3D` and `JacobianIK3D`. Add them as children of the `Skeleton3D`. They apply after the animation, in tree order.
- **Cosmetic layers run on every copy.** Grounding, look-at and IK are computed by each copy from its own pose. The network replicates only state such as aim, action and start time ([multiplayer.md](multiplayer.md)).
- **Grounding.** Correct a systematic retarget proportion error in the [model or import](assets.md#animation-import). For remaining foot height error or uneven ground, offset the hips by the lowest foot's error in a skeleton modifier on each copy.

## Traps

- **Tweening a Control inside a container** is undone by the next layout pass ([ui.md](ui.md)).
- **Root motion at loop boundaries** can jump by a whole cycle. Clamp or skip the frame where the clip wraps.

- **Custom timeline looping.** With `AnimationNodeAnimation.use_custom_timeline` enabled, set the node's `loop_mode` explicitly for a looping clip. The custom timeline uses the node's loop setting.
- **Stale bone poses at partial modifier influence (observed in 4.7.2).** A modifier can skip an unchanged bone without clearing its pending blend flag, and a later modifier can blend in a stale pose. If a grip or foot jumps on the first blended frame, keep the modifier's `influence` at 1 and interpolate from the incoming pose in the modifier's own code.
