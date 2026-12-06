#!/bin/zsh
# Uniform render of an STL: render.sh <in.stl> <out-prefix>
# Writes <out-prefix>-iso.png, -top.png and -front.png with the same camera and colour for every server.
set -e
in="$1"; out="$2"
tmp=$(mktemp -t abrender).scad
printf 'color("#d9a441") import("%s", convexity=10);\n' "$in" > "$tmp"
common=(--render --autocenter --viewall --imgsize=900,700 --colorscheme=Tomorrow --projection=p)
openscad -q -o "${out}-iso.png" "${common[@]}" --camera=0,0,0,55,0,35,0 "$tmp"
openscad -q -o "${out}-top.png" "${common[@]}" --camera=0,0,0,0,0,0,0 "$tmp"
openscad -q -o "${out}-front.png" "${common[@]}" --camera=0,0,0,90,0,0,0 "$tmp"
rm -f "$tmp"
