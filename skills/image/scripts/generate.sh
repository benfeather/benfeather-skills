#!/usr/bin/env bash
# generate.sh <output.png> <prompt> [--mask <mask.png> [--feather N] <image.png>] [reference-image...]
#
# Generates an image with Codex's image model (on the ChatGPT plan Codex is signed in with) and
# saves it to <output.png>. Reference images are attached for Codex to edit or follow. Prints the
# saved path, or Codex's log on failure.
#
# With --mask, it edits <image.png>, the first image given, only where <mask.png> is white. Codex's
# image tool takes no mask, so Codex redraws the whole image (kept as <output>.raw.png), and this
# script blends that into the input through the mask, feathered N px (default 8) inside the mask's
# edge, then checks that every pixel outside the mask still matches the input exactly. It prints the
# saved path, the raw one, and the seam drift: how far Codex's redraw strays from the input in a
# band around the mask, where a large drift shows as a seam.
set -euo pipefail

usage() {
  echo "usage: generate.sh <output.png> <prompt> [--mask <mask.png> [--feather N] <image.png>] [reference-image...]" >&2
  exit 2
}

[[ $# -ge 2 ]] || usage
output=$(realpath -m "$1")
prompt=$2
shift 2

mask=
feather=8
images=()
while [[ $# -gt 0 ]]; do
  case $1 in
    --mask)
      [[ $# -ge 2 && -f $2 ]] || { echo "--mask needs a mask image" >&2; exit 2; }
      mask=$(realpath "$2")
      shift 2
      ;;
    --feather)
      [[ $# -ge 2 && $2 =~ ^[0-9]+$ ]] || { echo "--feather needs whole pixels" >&2; exit 2; }
      feather=$2
      shift 2
      ;;
    -*) usage ;;
    *)
      [[ -f $1 ]] || { echo "image not found: $1" >&2; exit 2; }
      images+=("$(realpath "$1")")
      shift
      ;;
  esac
done

dir=$(dirname "$output")
mkdir -p "$dir"
work=$(mktemp -d -t codex-image.XXXXXX)
trap 'rm -rf "$work"' EXIT

# Codex writes here: the output itself, or with --mask the raw redraw to blend in
target=$output
request_tail=
if [[ -n $mask ]]; then
  [[ ${#images[@]} -gt 0 ]] || { echo "--mask needs the image to edit" >&2; exit 2; }
  input=${images[0]}
  [[ $input != "$output" ]] || { echo "write the edit to a new path, not over its input" >&2; exit 2; }
  size=$(magick identify -format '%wx%h' "${input}[0]")
  mask_size=$(magick identify -format '%wx%h' "${mask}[0]")
  [[ $mask_size == "$size" ]] || { echo "the mask is ${mask_size} but the image is ${size}" >&2; exit 2; }

  # The edit region: white where pixels may change
  magick "${mask}[0]" -alpha off -colorspace gray -threshold 50% -depth 8 "$work/edit.png"
  # Its bounding box, measured inside a black border so a region touching an edge still trims
  read -r bw bh bx by < <(magick "$work/edit.png" -bordercolor black -border 1 \
    -format '%@\n' info: | tr 'x+' '  ')
  [[ $bw -gt 0 && $(magick "$work/edit.png" -format '%[fx:maxima]' info:) != 0 ]] ||
    { echo "the mask is empty: paint the region to edit white" >&2; exit 2; }
  x0=$((bx - 1)) y0=$((by - 1))
  # The input with the region tinted magenta, to show Codex where to work
  magick "${input}[0]" -alpha off \( "$work/edit.png" -colorspace sRGB -type TrueColor \
    -fill magenta -opaque white -transparent black -channel A -evaluate Multiply 0.5 +channel \) \
    -composite "$work/region.png"

  target="${output%.*}.raw.png"
  images=("$input" "$work/region.png" "${images[@]:1}")
  request_tail="The first attached image is the one to edit, ${size} px. Change only the region tinted magenta in the second attached image: the box from (${x0}, ${y0}) to ($((x0 + bw - 1)), $((y0 + bh - 1))). The magenta only marks the region, so don't draw it. Keep the framing, the aspect ratio and everything outside that region as in the first image. Save the image tool's result as it comes: don't crop, paste, blend or paint it with code, since the caller blends it into the first image through the region itself."
  if [[ ${#images[@]} -gt 2 ]]; then
    request_tail+=" The attached images after the second are references to follow."
  fi
elif [[ ${#images[@]} -gt 0 ]]; then
  request_tail="The attached images are references: edit or follow them as the request says."
fi

request="Generate one image with your built-in image generation tool, not the CLI fallback.

${prompt}

Save the finished image as a PNG at exactly ${target}, then reply with only that path."
if [[ -n $request_tail ]]; then
  request+=$'\n\n'"$request_tail"
fi

log=$work/codex.log
attach=()
for image in "${images[@]}"; do
  attach+=("--image=$image")
done
if ! codex exec --skip-git-repo-check --ephemeral --sandbox workspace-write --cd "$dir" \
  "${attach[@]}" -- "$request" </dev/null >"$log" 2>&1; then
  echo "codex failed:" >&2
  tail -n 40 "$log" >&2
  exit 1
fi

if [[ ! -s $target ]] || ! file --brief --mime-type "$target" | grep -q '^image/'; then
  echo "codex finished without saving an image at $target:" >&2
  tail -n 40 "$log" >&2
  exit 1
fi

if [[ -z $mask ]]; then
  echo "$output"
  exit 0
fi

# Align the redraw to the input's size, then blend it in. The weight is 0 outside the mask and ramps
# (smoothstep) to 1 over the mask's outer `feather` px, so every pixel outside stays the input's.
# Every image gets an alpha channel, since -fx reads a missing one as 0.
magick "${target}[0]" -resize "${size}!" -alpha set "$work/aligned.png"
if [[ $feather -gt 0 ]]; then
  magick "$work/edit.png" -morphology Distance Euclidean:4,1 -level "0,$feather" \
    -function Polynomial -2,3,0,0 "$work/weight.png"
else
  cp "$work/edit.png" "$work/weight.png"
fi
keep_alpha=()
channels=$(magick identify -format '%[channels]' "${input}[0]")
[[ ${channels%% *} == *a ]] || keep_alpha=(-alpha off)
magick "${input}[0]" -alpha set "$work/aligned.png" \( "$work/weight.png" -alpha off \) \
  -channel RGBA -fx 'u*(1-u[2].r)+v*u[2].r' +channel "${keep_alpha[@]}" "$output"

# The guarantee: outside the mask, the saved file decodes to the input's exact pixels
outside=$(magick "${input}[0]" "${output}[0]" -alpha set \( "$work/edit.png" -negate -alpha off \) \
  -channel RGBA -fx 'u[2].r*abs(u-v)' -format '%[max]' info:)
if ! awk -v d="$outside" 'BEGIN { exit !(d == 0) }'; then
  echo "pixels outside the mask changed (max difference ${outside}): $output is not a clean edit" >&2
  exit 1
fi

# Seam drift: the redraw's mean difference from the input in a band twice the feather (12 px at
# least) around the mask, as a percentage of full scale
band=$((feather * 2 > 12 ? feather * 2 : 12))
magick "$work/edit.png" \( +clone -morphology Dilate "Disk:$band" \) -compose MinusDst -composite \
  "$work/ring.png"
drift=$(magick "${input}[0]" "$work/aligned.png" -alpha set \( "$work/ring.png" -alpha off \) \
  -channel RGB -fx 'u[2].r*abs(u-v)' +channel -alpha off -colorspace gray \
  "$work/ring.png" -format '%[fx:mean]\n' info: | paste -sd' ' | awk '{ printf "%.1f", 100 * $1 / $2 }')

echo "$output"
echo "raw: $target"
echo "seam drift: ${drift}%"
