// Wall holder for a broom handle, two M4 countersunk screws
// PRINT ORIENTATION: standing on its 22 mm edge, plate vertical, as modelled

// Diameter of the broom handle (mm)
handle_d = 28; // [15:0.5:40]
// Clearance around the handle (mm)
clearance = 0.6; // [0:0.1:2]
// Wall thickness of the clip ring (mm)
ring_wall = 4; // [2:0.5:8]
// Height of the holder along the handle (mm)
height = 22; // [10:1:50]
// Opening angle of the clip (degrees)
opening = 100; // [60:5:140]
// Thickness of the wall plate (mm)
plate_t = 5; // [3:0.5:10]
// Width of the wall plate (mm)
plate_w = 70; // [40:1:120]
// Screw clearance hole for M4 (mm)
screw_d = 4.5;
// Countersink head diameter for M4 (mm)
head_d = 8.6;
// Gap between wall and handle (mm)
standoff = 6; // [2:1:20]

$fn = 96;

inner_r = handle_d / 2 + clearance;
outer_r = inner_r + ring_wall;
ring_y = -(plate_t + standoff + inner_r);
hole_x = plate_w / 2 - 9;

module plate() {
  difference() {
    translate([-plate_w / 2, -plate_t, 0])
      cube([plate_w, plate_t, height]);
    for (x = [-hole_x, hole_x]) translate([x, 0, height / 2]) rotate([90, 0, 0]) {
      translate([0, 0, -1]) cylinder(d = screw_d, h = plate_t + 2);
      // countersink opens towards the front
      translate([0, 0, plate_t - (head_d - screw_d) / 2])
        cylinder(d1 = screw_d, d2 = head_d, h = (head_d - screw_d) / 2 + 0.01);
    }
  }
}

module ring() {
  difference() {
    union() {
      translate([0, ring_y, 0]) cylinder(r = outer_r, h = height);
      // neck that joins the ring to the plate
      translate([-outer_r * 0.6, ring_y, 0]) cube([outer_r * 1.2, -ring_y - plate_t + 0.01, height]);
    }
    translate([0, ring_y, -1]) cylinder(r = inner_r, h = height + 2);
    // opening at the front
    translate([0, ring_y, -1]) rotate([0, 0, -90 - opening / 2])
      rotate_extrude(angle = opening) square([outer_r + 1, height + 2]);
  }
  // rounded tips of the clip
  for (a = [-90 - opening / 2, -90 + opening / 2])
    translate([0, ring_y, 0]) rotate([0, 0, a]) translate([inner_r + ring_wall / 2, 0, 0])
      cylinder(d = ring_wall, h = height);
}

difference() {
  union() { plate(); ring(); }
  // keep the screw heads reachable through the neck
  for (x = [-hole_x, hole_x]) translate([x, 0.01, height / 2]) rotate([90, 0, 0])
    cylinder(d = head_d + 1, h = plate_t + standoff + 30, $fn = 48) ;
}
