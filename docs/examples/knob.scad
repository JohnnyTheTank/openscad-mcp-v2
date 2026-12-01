// Replacement knob for a 6 mm D-shaft
// PRINT ORIENTATION: top up, shaft hole down, as modelled

// Shaft diameter (mm)
shaft_d = 6; // [3:0.1:10]
// Width across the flat of the D (mm)
shaft_flat = 4.6; // [2:0.1:9]
// Clearance on the shaft (mm)
fit = 0.15; // [0:0.05:0.5]
// Depth of the shaft hole (mm)
shaft_depth = 12; // [5:1:25]
// Diameter of the knob (mm)
knob_d = 36; // [15:1:70]
// Height of the knob (mm)
knob_h = 18; // [8:1:40]
// Number of grip flutes
flutes = 18; // [0:1:40]
// Depth of the grip flutes (mm)
flute_depth = 1.4; // [0.5:0.1:3]

$fn = 96;

module grip_body() {
  difference() {
    union() {
      cylinder(d = knob_d, h = knob_h - 3);
      // chamfered top
      translate([0, 0, knob_h - 3]) cylinder(d1 = knob_d, d2 = knob_d - 6, h = 3);
    }
    for (i = [0:flutes - 1]) rotate([0, 0, i * 360 / flutes])
      translate([knob_d / 2 + flute_depth * 0.4, 0, -1]) cylinder(r = flute_depth * 1.4, h = knob_h + 2, $fn = 24);
  }
}

difference() {
  grip_body();
  // D-shaft hole from below
  translate([0, 0, -0.01]) intersection() {
    cylinder(d = shaft_d + 2 * fit, h = shaft_depth);
    translate([-(shaft_d / 2 + fit), -(shaft_d / 2 + fit), 0])
      cube([shaft_d + 2 * fit, shaft_flat + 2 * fit, shaft_depth]);
  }
  // pointer notch on top
  translate([0, knob_d / 2 - 7, knob_h - 1]) cylinder(d = 3, h = 2, $fn = 24);
}
