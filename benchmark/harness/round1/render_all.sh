#!/bin/zsh
# render_all.sh <server...>: renders every plate.stl uniformly to renders/<server>/<model>-{iso,top,front}.png
cd "${0:A:h}"
for s in "$@"; do
  mkdir -p renders/$s
  for d in ../runs/$s/*/; do
    m=$(basename $d)
    [[ -f $d/plate.stl ]] || continue
    [[ -f renders/$s/$m-iso.png ]] && continue
    ./render.sh ${d:A}/plate.stl renders/$s/$m || echo "FAIL $s $m"
  done
done
echo done "$@"
