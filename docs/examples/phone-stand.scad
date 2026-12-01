// Phone stand with a cable slot, for phones up to 12 mm thick
// PRINT ORIENTATION: standing on its base, as modelled; the back leans 22°, the brace about 45°, no supports

// Width of the stand (mm)
width = 70; // [40:1:120]
// Leaning angle of the phone from vertical (degrees)
lean = 22; // [10:1:40]
// Height of the back support (mm)
back_h = 85; // [50:1:140]
// Depth of the base (mm)
base_d = 80; // [50:1:140]
// Material thickness (mm)
t = 4; // [3:0.5:8]
// Thickness of the phone with case (mm)
phone_t = 12; // [6:0.5:20]
// Height of the front lip (mm)
lip_h = 10; // [5:1:20]
// Width of the slot for the charging cable (mm)
cable_slot = 14; // [0:1:25]

$fn = 48;

// side profile in the Y-Z plane, extruded along X
module profile() {
  // base
  square([base_d, t]);
  // front lip and the ledge the phone stands on
  translate([0, 0]) square([t, lip_h + t]);
  translate([0, 0]) square([phone_t + t, t * 2]);
  // back support, leaning back
  translate([phone_t + t, t]) rotate(-lean) square([t, back_h]);
  // brace from the back support to the end of the base
  hull() {
    translate([phone_t + t + sin(lean) * back_h * 0.55 + cos(lean) * t / 2, t + cos(lean) * back_h * 0.55 - sin(lean) * t / 2]) circle(d = t);
    translate([base_d - t / 2, t / 2]) circle(d = t);
  }
}

difference() {
  rotate([90, 0, 90]) linear_extrude(width) profile();
  // slot through the ledge and the lip for the charging cable
  translate([width / 2 - cable_slot / 2, -1, -1]) cube([cable_slot, phone_t + t + 1, lip_h + t + 2]);
}
