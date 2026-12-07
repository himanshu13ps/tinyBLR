// The 3D view needs WebGL, so only its pure parts are tested here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sunPosition } from "../js/view3d.js";

const ist = (h, m) => Date.UTC(2026, 11, 7, h, m) - 5.5 * 3600e3;

test("the sun is up by day and down at night over Bengaluru", () => {
  assert.ok(sunPosition(ist(12, 20)).elevation > 50); // December noon: ~54°
  assert.ok(sunPosition(ist(9, 0)).elevation > 20);
  assert.ok(sunPosition(ist(0, 0)).elevation < -60);
  assert.ok(sunPosition(ist(19, 0)).elevation < 0);
});

test("morning sun is in the east, evening sun in the west, noon sun to the south", () => {
  assert.ok(sunPosition(ist(8, 0)).dir.x > 0.5);
  assert.ok(sunPosition(ist(17, 0)).dir.x < -0.5);
  // three.js axes: +Z is south. In December the sun stays south of 13°N.
  assert.ok(sunPosition(ist(12, 20)).dir.z > 0.4);
});
