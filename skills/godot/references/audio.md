# Audio

Buses, players and streams. What to play and when is `game-dev`'s feel. A headless run uses dummy audio, so judge sound in a real run.

## Buses

- **Route every player to a named bus** (Music, SFX, Voice, UI, Ambience), each sending to Master. Leave Master some headroom with a limiter on it. Look up a bus with `AudioServer.get_bus_index(&"Music")` and check the result isn't -1.
- **Volume sliders are linear, buses are in dB.** Map a slider value `v` (0 to 1) with `linear_to_db(v * v)` or a similar curve, and handle 0 as mute (`set_bus_mute`). `linear_to_db(0.0)` is negative infinity, which breaks tweens and arithmetic.
- **Ducking**: put a compressor on the Music bus with Voice as its sidechain. Starting values are a threshold around -30 dB, a ratio of 4:1 to 8:1 and a release of 300 to 500 ms; tune by ear. Code that sets volumes would overwrite the player's settings.

## Players and streams

- `AudioStreamPlayer` is for non-positional sound, `AudioStreamPlayer3D` for positional. The camera is the default 3D listener, and an `AudioListener3D` made current overrides it, for example to hear from a third-person character.
- `AudioStreamRandomizer` varies pitch and volume, and picks between clips, without code.
- `AudioStreamInteractive` switches music clips on beat or bar boundaries with transitions. `AudioStreamSynchronized` plays stems in sample-aligned sync. Calling `play()` on several players in a row doesn't keep them aligned.
- **Timing to the music**: the audible position is `get_playback_position() + AudioServer.get_time_since_last_mix() - AudioServer.get_output_latency()`.
- **Crossfades**: kill the previous fade's tween before starting a new one. -40 dB is quiet but not silent, so stop the player when the fade ends.

## Traps

- **`max_polyphony`** defaults to 1, so a short sound repeated quickly cuts off the previous play.
- **Leaks at quit**: a sound still playing at shutdown can show up as a leak until the next mix. Stop the players before quitting.
