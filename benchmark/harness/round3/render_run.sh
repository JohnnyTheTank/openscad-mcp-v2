#!/bin/zsh
# render_run.sh <run...>: uniform renders per model to renders/<run>/<model>-{plate,asm,asm2}.png
# plate = print plate (iso); asm = parts in the position of use, one colour per part (iso from front-right and from back-left)
cd "${0:A:h}"
cols=("#d9a441" "#4a7fb5" "#8fb35a" "#c0504d" "#8064a2" "#4bacc6" "#f79646" "#7f7f7f")
common=(--autocenter --viewall --imgsize=900,700 --colorscheme=Tomorrow --projection=p)
for r in "$@"; do
  mkdir -p renders/$r
  for d in ../runs/$r/*/; do
    m=$(basename $d); d=${d:A}
    [[ -f $d/plate.stl ]] || continue
    [[ -f renders/$r/$m-asm.png ]] && continue
    tp=$(mktemp -t r3p).scad; ta=$(mktemp -t r3a).scad
    printf 'color("#d9a441") import("%s", convexity=10);\n' "$d/plate.stl" > $tp
    i=1; : > $ta
    for f in $d/asm_*.stl(N); do printf 'color("%s") import("%s", convexity=10);\n' "${cols[$(( (i-1) % 8 + 1 ))]}" "$f" >> $ta; i=$((i+1)); done
    [[ -s $ta ]] || cp $tp $ta
    openscad -q -o renders/$r/$m-plate.png $common --camera=0,0,0,55,0,35,0 $tp || echo "FAIL plate $r $m"
    openscad -q -o renders/$r/$m-asm.png $common --camera=0,0,0,60,0,30,0 $ta || echo "FAIL asm $r $m"
    openscad -q -o renders/$r/$m-asm2.png $common --camera=0,0,0,60,0,210,0 $ta || echo "FAIL asm2 $r $m"
    rm -f $tp $ta
  done
  echo "done $r"
done
