// Mounting plate for two holes on a 40 mm pitch.
// PRINT ORIENTATION: flat on the bed, holes along Z, as modelled

// Plate length (mm)
length = 60; // [40:1:120]
// Plate width (mm)
width = 40; // [20:1:80]
// Corner radius (mm)
corner_r = 4; // [1:0.5:10]
// Hole spacing, centre to centre (mm)
pitch = 40; // [20:1:48]
// Through hole diameter (mm)
bore = 5; // [3:0.1:8]
// Plate thickness (mm)
thickness = 6; // [2:0.5:10]

$fn = 64;

difference() {
  linear_extrude(height = thickness)
    offset(r = corner_r) square([length - 2 * corner_r, width - 2 * corner_r], center = true);
  for (x = [-pitch / 2, pitch / 2])
    translate([x, 0, -1]) cylinder(h = thickness + 2, d = bore);
}
