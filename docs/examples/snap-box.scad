// Box with a snap-fit lid, printed side by side
// PRINT ORIENTATION: box and lid next to each other, open sides up, as modelled

// Inner width of the box (mm)
inner_w = 60; // [20:1:200]
// Inner depth of the box (mm)
inner_d = 40; // [20:1:200]
// Inner height of the box (mm)
inner_h = 30; // [10:1:150]
// Wall thickness (mm)
wall = 2; // [1.2:0.2:4]
// Outer corner radius (mm)
corner_r = 4; // [1:0.5:10]
// Height of the lid lip that goes into the box (mm)
lip_h = 5; // [3:0.5:10]
// Clearance between lip and box wall (mm)
fit = 0.25; // [0.1:0.05:0.6]
// Height of the snap bead (mm)
bead = 0.6; // [0.3:0.1:1.2]
// Gap between box and lid on the print bed (mm)
gap = 8;
// all: box and lid side by side; box or lid: that part alone
part = "all"; // [all, box, lid]

$fn = 64;

outer_w = inner_w + 2 * wall;
outer_d = inner_d + 2 * wall;

module rbox(w, d, h, r) {
  linear_extrude(h) offset(r = r) offset(delta = -r) square([w, d], center = true);
}

module box() {
  difference() {
    rbox(outer_w, outer_d, inner_h + wall, corner_r);
    translate([0, 0, wall]) rbox(inner_w, inner_d, inner_h + 1, max(corner_r - wall, 0.5));
    // groove for the snap bead, centred where the lid's bead sits when the lid is on
    translate([0, 0, wall + inner_h - lip_h / 2 - bead * 0.75])
      rbox(inner_w + 2 * bead, inner_d + 2 * bead, bead * 1.5, max(corner_r - wall, 0.5));
  }
}

module lid() {
  lw = inner_w - 2 * fit;
  ld = inner_d - 2 * fit;
  lr = max(corner_r - wall - fit, 0.5);
  rbox(outer_w, outer_d, wall, corner_r);
  difference() {
    union() {
      translate([0, 0, wall - 0.01]) rbox(lw, ld, lip_h, lr);
      translate([0, 0, wall + lip_h / 2 - bead * 0.6]) rbox(lw + 2 * bead * 0.8, ld + 2 * bead * 0.8, bead * 1.2, lr);
    }
    translate([0, 0, wall]) rbox(lw - 2 * 1.6, ld - 2 * 1.6, lip_h + 1, max(lr - 1.6, 0.5));
  }
}

if (part == "box") box();
else if (part == "lid") lid();
else {
  translate([-(outer_w + gap) / 2, 0, 0]) box();
  translate([(outer_w + gap) / 2, 0, 0]) lid();
}
