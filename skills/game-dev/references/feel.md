# Feel

How actions respond. A shipped game's number below is one example.

## Input forgiveness

- **Buffering** keeps an early press for a moment and fires it as soon as the action becomes legal. **Coyote time** allows a jump just after leaving the ledge. They're separate timers, tuned separately. Celeste uses 0.1 s of coyote time; 80 to 150 ms for each is a first guess.
- **Test the edges**: holding versus pressing, a stale buffered press, pause, death and reset, and an action firing twice.
- **Variable jump height**: take off on the press, and while the button is held keep rising. An early release cuts upward speed or raises gravity. A hang at the apex and stronger gravity on the way down are separate knobs.

## Latency

Measure from the press to the first change on screen, on the target hardware, through input sampling, the update, animation, rendering, the display and the network. Separately, measure how long until the action resolves. One frame is 16.7 ms at 60 Hz and 33.3 ms at 30 Hz. Compare the distribution and the worst case, not only the average. A visible reaction on the first frame can hide a slower resolution.

## Feedback

- **Layer 2 to 3 channels per event** (animation, sound, particles, camera, haptics), scaled by how much the event matters. Tune onset, impact, recovery and cancel separately, keep essential information in more than one channel, and never cover up the next decision.
- **Hit-stop**: first guesses are 0.04 to 0.06 s for light hits and 0.10 to 0.15 s for heavy ones. It runs on an unscaled timer. Coordinate overlapping stops so an earlier one can't end a later, longer one.
- **Shake**: keep a trauma value (0 to 1) that hits add to and that decays over time, and shake by trauma squared or cubed, so big hits stand out. Shake an offset on the camera or the visuals, never a physics transform or the player's aim.
- **Easing**: back-out for overshoot, cubic or quad-out for settling, sine-in-out for transitions.
- **Keep effects apart from aim**: recoil and kick are offsets that recover on their own, layered on top of where the player aims. Recovering them never undoes the player's own movement.
- **Options**: offer reduced shake, reduced motion and reduced flashing. Keep flashes to three a second or fewer.

## Camera

- **Smoothing that's independent of frame rate** uses `1 - exp(-rate * dt)` as its weight. A fixed fraction each frame changes with the frame rate.
- **2D follow, in order**: a deadzone, then a separately eased look-ahead, then smoothing, then bounds that include half the view. When the view is wider than the level, center on that axis. For several targets, fit their padded bounding box with a zoom cap.
- **After a cut or teleport**, reset the smoothing so the camera doesn't sweep across the space between.
- **Third person**: collision from a spring arm or ray must account for the camera's own volume and near plane. Pull in quickly and ease back out slowly.

## Sound as feedback

- Every action that changes state has a sound. Vary repeated sounds in pitch and choice of clip, and limit how many play at once.
- **Adaptive music**: _vertical_ layers share one timeline and crossfade with intensity. _Horizontal_ segments switch on a beat, bar or phrase, with bridges or stingers for events. Smooth the intensity value, and give it separate thresholds going up and coming down so the music doesn't flicker between states.
- **Fair warning**: a threat is heard from its own position long enough before it can hit to react, for example at least 0.7 s ([coop.md](coop.md) applies it to threats off-screen).
