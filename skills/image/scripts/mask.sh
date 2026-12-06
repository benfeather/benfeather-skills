#!/usr/bin/env bash
# mask.sh <mask.png> <image.png | WIDTHxHEIGHT> <shape>... [--grow N]
#
# Draws an edit mask for `generate.sh --mask`: white where the edit may change pixels, black where
# they must stay. Shapes, in whole pixels of the image (origin top left), each may repeat:
#   --rect X,Y,W,H              a rectangle
#   --poly "X,Y X,Y X,Y ..."    a polygon, three or more points
#   --line X1,Y1,X2,Y2,WIDTH    a strip WIDTH px wide along a line, for a rod, handle or edge
#   --grow N                    then dilate the whole mask by N px, the margin around the shapes
# Given an image, it also writes <mask>.preview.png, the image with the mask tinted magenta, to
# check with `read`. Prints the mask's path, then the preview's.
set -euo pipefail

usage() {
  echo 'usage: mask.sh <mask.png> <image.png | WxH> (--rect X,Y,W,H | --poly "X,Y X,Y X,Y..." | --line X1,Y1,X2,Y2,WIDTH)... [--grow N]' >&2
  exit 2
}

[[ $# -ge 3 ]] || usage
mask=$(realpath -m "$1")
base=$2
shift 2

image=
if [[ $base =~ ^[0-9]+x[0-9]+$ ]]; then
  size=$base
elif [[ -f $base ]]; then
  image=$(realpath "$base")
  size=$(magick identify -format '%wx%h' "${image}[0]")
else
  echo "not an image or a WIDTHxHEIGHT size: $base" >&2
  exit 2
fi

num='-?[0-9]+'
draws=()
grow=0
while [[ $# -gt 0 ]]; do
  [[ $# -ge 2 ]] || usage
  case $1 in
    --rect)
      [[ $2 =~ ^($num),($num),($num),($num)$ ]] || { echo "bad --rect (want X,Y,W,H): $2" >&2; exit 2; }
      IFS=, read -r x y w h <<<"$2"
      draws+=(-stroke none -draw "rectangle $x,$y $((x + w - 1)),$((y + h - 1))")
      ;;
    --poly)
      read -r -a points <<<"$2"
      [[ ${#points[@]} -ge 3 ]] || { echo "--poly needs three or more points: $2" >&2; exit 2; }
      for point in "${points[@]}"; do
        [[ $point =~ ^($num),($num)$ ]] || { echo "bad --poly point (want X,Y): $point" >&2; exit 2; }
      done
      draws+=(-stroke none -draw "polygon ${points[*]}")
      ;;
    --line)
      [[ $2 =~ ^($num),($num),($num),($num),($num)$ ]] || { echo "bad --line (want X1,Y1,X2,Y2,WIDTH): $2" >&2; exit 2; }
      IFS=, read -r x1 y1 x2 y2 width <<<"$2"
      draws+=(-stroke white -strokewidth "$width" -draw "line $x1,$y1 $x2,$y2")
      ;;
    --grow)
      [[ $2 =~ ^[0-9]+$ ]] || { echo "bad --grow (want whole pixels): $2" >&2; exit 2; }
      grow=$2
      ;;
    *) usage ;;
  esac
  shift 2
done
[[ ${#draws[@]} -gt 0 ]] || usage

mkdir -p "$(dirname "$mask")"
grow_args=()
[[ $grow -gt 0 ]] && grow_args=(-morphology Dilate "Disk:$grow")
# Hard edges: generate.sh feathers the seam itself, inside the mask
magick -size "$size" xc:black +antialias -fill white "${draws[@]}" "${grow_args[@]}" \
  -threshold 50% -alpha off -colorspace gray -depth 8 "$mask"

if [[ $(magick "$mask" -format '%[fx:maxima]' info:) == 0 ]]; then
  echo "the mask is empty: every shape fell outside the $size image" >&2
  exit 1
fi
echo "$mask"

if [[ -n $image ]]; then
  preview="${mask%.*}.preview.png"
  magick "${image}[0]" -alpha off \( "$mask" -colorspace sRGB -type TrueColor \
    -fill magenta -opaque white -transparent black -channel A -evaluate Multiply 0.5 +channel \) \
    -composite "$preview"
  echo "$preview"
fi
