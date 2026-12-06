---
name: image
description: Generates and edits images with Codex's image model. Use when asked to create or change an image, icon, illustration, texture or mockup.
---

# Images

Images come from the Codex CLI, which has an image model. `scripts/generate.sh` runs it:

```sh
bash <this skill's directory>/scripts/generate.sh <output.png> "<prompt>" [reference-image...]
```

It prints the saved path, or Codex's log when it fails. A run takes about a minute.

## Steps

1. **Write the prompt as a brief.** Name the subject, style, composition, colours, background (transparent or a colour) and any text that must appear, spelled exactly. Carry over every constraint the user gave. Pass the images to edit or match as references, and say in the prompt what to keep and what to change.
2. **Pick the output path**: where the user or project wants it, else a descriptive name in the scratchpad. A new name for each attempt keeps earlier ones to compare.
3. **Run `scripts/generate.sh`**, as a masked edit when the change is local (below).
4. **Check the image** by opening it with `read`, against every point of the brief. Regenerate with a sharpened prompt when a point is missed.

The work is done when the saved image meets the brief, or three attempts are spent and the report says what still falls short.

## Masked edits

Mask the edit when the image is approved except for one region: a bent prop, a wrong hand, a stray mark. An unmasked edit redraws the whole picture and drifts everywhere, so approved details change. Regenerate unmasked when the change reaches the composition or most of the picture.

1. **Draw the mask** with `scripts/mask.sh`, in the image's pixels, then `read` the preview it writes (the mask tinted magenta over the image):

   ```sh
   bash <this skill's directory>/scripts/mask.sh <mask.png> <image.png> \
     [--rect X,Y,W,H] [--poly "X,Y X,Y X,Y ..."] [--line X1,Y1,X2,Y2,WIDTH] [--grow N]
   ```

   Shapes repeat and add up; `--grow` widens the whole mask by N px. Cover where the thing is now and where it will be, plus a **margin** of 16 px or more beyond both: the mask's outer 8 px (the feather) blend old and new. End the mask where the object ends or passes behind something, so the seam crosses background. A seam across the object shows as a step wherever the redraw comes out a few pixels wider.

2. **Sketch a change of shape** (straighten, move, resize a part). The image model keeps the shapes it sees, so a prompt alone leaves a bowed handle bowed. Paint the change roughly into a copy, then edit the copy: grey out what goes away and draw the new shape in flat colour, inside the mask less its feather.

   ```sh
   magick mask.png -morphology Erode Disk:9 inside.png
   magick image.png inside.png \( -size WxH xc:none -stroke '#e8920a' -strokewidth 24 -draw 'line X1,Y1 X2,Y2' \) \
     -fx 'u[1].r > 0.5 ? (u[2].a > 0.5 ? u[2] : 0.54) : u' -alpha off sketch.png
   ```

   Black out of `inside.png` whatever must survive inside the mask, such as a hand gripping the handle. The prompt then asks Codex to fill the grey with what lies behind and to render the flat shape in the picture's style. A change of colour, texture or detail needs no sketch.

3. **Run the masked edit**, with the image (or its sketch) as the first image after the flags:

   ```sh
   bash <this skill's directory>/scripts/generate.sh <output.png> "<prompt>" --mask <mask.png> [--feather N] <image.png> [reference-image...]
   ```

   Codex redraws the whole image (kept as `<output>.raw.png`); the script blends it in through the mask, fails when a pixel outside it changed, and prints the **seam drift**, the redraw's mean difference from the input around the mask. A few percent is normal; far more means Codex moved or recoloured the picture, and the seams will show.

4. **Check the seams** in a zoomed crop (`magick out.png -crop WxH+X+Y -scale 300% crop.png`, then `read`), along with the brief.

## Report

- the image's absolute path, embedded as an image
- the prompt that produced it
- any point of the brief it misses
