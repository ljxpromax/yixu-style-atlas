import test from "node:test";
import assert from "node:assert/strict";
import { projectLatent } from "../app/lib/latent-map.ts";

const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
const variance = (points, dimension) => points.reduce((sum, p) => sum + p[dimension] ** 2, 0) / points.length;

test("PCA handles empty, single, zero-variance and one-dimensional inputs", () => {
  assert.deepEqual(projectLatent([]), []);
  assert.deepEqual(projectLatent([[4, 8]]), [[0, 0]]);
  assert.deepEqual(projectLatent([[4, 8], [4, 8], [4, 8]]), [[0, 0], [0, 0], [0, 0]]);
  assert.deepEqual(projectLatent([[-2], [2]]), [[-2, 0], [2, 0]]);
  for (const invalid of [[[1], [2, 3]], [[NaN]], [[]], [[Infinity, 1]], [["a", 1]], Array(2049).fill([1, 2])]) {
    assert.throws(() => projectLatent(invalid), /无效/);
  }
});

test("PCA centers and preserves every pair distance when the data has rank at most two", () => {
  const points = [[3, 0, 1], [-3, 0, 1], [0, 1, 1], [0, -1, 1]];
  const projected = projectLatent(points);
  assert.ok(variance(projected, 0) >= variance(projected, 1));
  for (let dimension = 0; dimension < 2; dimension++) {
    assert.ok(Math.abs(projected.reduce((sum, p) => sum + p[dimension], 0)) < 1e-10);
  }
  for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
    assert.ok(Math.abs(distance(points[i], points[j]) - distance(projected[i], projected[j])) < 1e-10);
  }
});

test("PCA captures the two largest covariance eigenvalues and drops the third", () => {
  const points = [[3, 0, 0], [-3, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, 1], [0, 0, -1]];
  const projected = projectLatent(points);
  assert.ok(Math.abs(variance(projected, 0) - 3) < 1e-10);
  assert.ok(Math.abs(variance(projected, 1) - 4 / 3) < 1e-10);
  assert.ok(Math.abs(projected.reduce((sum, p) => sum + p[0] * p[1], 0)) < 1e-10);
});

test("PCA is translation invariant and recovers rotated non-axis-aligned covariance", () => {
  const angle = .673;
  const points = [[3, 0, 0], [-3, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, 1], [0, 0, -1]];
  const rotated = points.map(([x, y, z]) => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle), z]);
  const projected = projectLatent(rotated);
  const translated = projectLatent(rotated.map(p => p.map((x, i) => x + 10 * (i + 1))));
  assert.ok(Math.abs(variance(projected, 0) - 3) < 1e-10);
  assert.ok(Math.abs(variance(projected, 1) - 4 / 3) < 1e-10);
  for (let i = 0; i < projected.length; i++) assert.ok(distance(projected[i], translated[i]) < 1e-10);
});

test("PCA does not lose a rank-one direction orthogonal to a fixed power-iteration seed", () => {
  const direction = [Math.sin(2 * 1.37), -Math.sin(1.37)];
  const points = [-2, -1, 1, 2].map(scale => direction.map(x => x * scale));
  const projected = projectLatent(points);
  assert.ok(variance(projected, 0) > 1);
  assert.ok(variance(projected, 1) < 1e-15);
  assert.ok(Math.abs(distance(projected[0], projected[3]) - distance(points[0], points[3])) < 1e-10);
  assert.deepEqual(projectLatent(points), projected);
});
