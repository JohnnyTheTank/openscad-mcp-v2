// Source of assets/icon.png (the MCPB bundle's icon). To regenerate:
//   openscad --render=true --imgsize=1024,1024 --colorscheme=Tomorrow --camera=30,20,18,55,0,35,190 \
//     --projection=p -o icon_raw.png assets/icon.scad
//   magick icon_raw.png -fuzz 1% -transparent 'rgb(248,248,248)' -trim +repage -resize 400x400 part.png
//   magick -size 512x512 xc:none -fill '#22313f' -draw "roundrectangle 0,0 511,511 96,96" bg.png
//   magick bg.png part.png -gravity center -composite assets/icon.png
$fn = 96;
// a printable bracket: rounded plate, upright wall, two countersunk holes
module rbox(s, r) hull() for (x = [r, s[0]-r], y = [r, s[1]-r]) translate([x, y, 0]) cylinder(r = r, h = s[2]);
color("#f9c74f") difference() {
  union() {
    rbox([60, 40, 8], 6);
    translate([0, 32, 0]) rbox([60, 8, 44], 3);
  }
  for (x = [16, 44]) translate([x, 16, -1]) { cylinder(d = 7, h = 20); translate([0,0,6]) cylinder(d1 = 7, d2 = 14, h = 3.5); }
  translate([30, 41, 28]) rotate([90, 0, 0]) cylinder(d = 12, h = 12);
}
