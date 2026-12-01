import test from "node:test";
import assert from "node:assert/strict";
import {
  LOOKS,
  averageVectors,
  clampVector,
  closestLook,
  describeVector,
  deriveProfile,
  isStyleVector,
  restoreStyleState,
  sanitizeSignals,
} from "../app/lib/style-model.ts";

test("empty evidence never invents a vector or a closest style", () => {
  const profile = deriveProfile([]);
  assert.equal(profile.inspire.vector, null);
  assert.equal(profile.wear.vector, null);
  assert.equal(profile.inspire.closestLook, null);
  assert.deepEqual(profile.wear.reasons, []);
  assert.equal(profile.coverage, 0);
  assert.equal(profile.count, 0);
});

test("visual inspiration and willingness to wear remain independent", () => {
  const profile = deriveProfile([
    { lookId: LOOKS[0].id, type: "inspire" },
    { lookId: LOOKS[1].id, type: "wear" },
  ]);
  assert.deepEqual(profile.inspire.vector, LOOKS[0].vector);
  assert.deepEqual(profile.wear.vector, LOOKS[1].vector);
  assert.equal(profile.inspire.closestLook.id, LOOKS[0].id);
  assert.equal(profile.wear.closestLook.id, LOOKS[1].id);
  assert.equal(profile.coverage, 25);
});

test("multiple choices average only the selected channel; removal recomputes", () => {
  const signals = [
    { lookId: LOOKS[0].id, type: "wear" },
    { lookId: LOOKS[1].id, type: "wear" },
  ];
  const profile = deriveProfile(signals);
  assert.equal(profile.wear.vector.decoration, 15);
  assert.equal(profile.wear.vector.contrast, 47);
  assert.equal(profile.wear.count, 2);
  assert.equal(profile.inspire.vector, null);
  assert.deepEqual(deriveProfile(signals.slice(1)).wear.vector, LOOKS[1].vector);
  assert.equal(deriveProfile([]).wear.vector, null);
});

test("duplicates, unknown looks, invalid kinds, and malformed saved data are ignored", () => {
  const valid = { lookId: LOOKS[0].id, type: "wear" };
  const profile = deriveProfile([
    valid, valid, null, 7, {},
    { lookId: "unknown", type: "wear" },
    { lookId: LOOKS[1].id, type: "personality" },
  ]);
  assert.equal(profile.count, 1);
  assert.equal(profile.wear.count, 1);
  assert.equal(profile.coverage, 13);
  assert.deepEqual(sanitizeSignals({ lookId: LOOKS[0].id, type: "wear" }), []);
  assert.equal(deriveProfile(undefined).count, 0);
});

test("two signals on one reference do not inflate reference coverage", () => {
  const profile = deriveProfile([
    { lookId: LOOKS[0].id, type: "inspire" },
    { lookId: LOOKS[0].id, type: "wear" },
  ]);
  assert.equal(profile.count, 2);
  assert.equal(profile.coverage, 13);
});

test("vectors are bounded and non-finite input cannot poison calculations", () => {
  assert.deepEqual(clampVector({ decoration: -20, contrast: 180, structure: NaN, ease: Infinity }), {
    decoration: 0, contrast: 100, structure: 50, ease: 50,
  });
  assert.equal(averageVectors([]), null);
  assert.deepEqual(averageVectors([
    { decoration: -100, contrast: 200, structure: 20, ease: 40 },
    { decoration: 100, contrast: 0, structure: 80, ease: 60 },
  ]), { decoration: 50, contrast: 50, structure: 50, ease: 50 });
  assert.equal(closestLook(null), null);
});

test("all hand-labelled looks remain in the declared reference-sheet order", () => {
  assert.deepEqual(LOOKS.map((look) => look.imageIndex), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(new Set(LOOKS.map((look) => look.id)).size, 8);
  for (const look of LOOKS) assert.equal(closestLook(look.vector).id, look.id);
});

test("manual-vector validation rejects incomplete, out-of-range and non-finite values", () => {
  const complete = { decoration: 0, contrast: 100, structure: 50, ease: 75 };
  assert.equal(isStyleVector(complete), true);
  for (const invalid of [
    null, [], {},
    { decoration: 0, contrast: 100, structure: 50 },
    { ...complete, contrast: 101 },
    { ...complete, decoration: -1 },
    { ...complete, ease: NaN },
    { ...complete, ease: Infinity },
    { ...complete, ease: "75" },
  ]) assert.equal(isStyleVector(invalid), false);
});

test("restoring corrupt manual coordinates preserves valid choices without inventing a profile", () => {
  const signals = [{ lookId: LOOKS[1].id, type: "wear" }];
  for (const overrides of [
    {}, { decoration: 50 }, { ...LOOKS[1].vector, ease: 150 }, { ...LOOKS[1].vector, contrast: NaN },
  ]) {
    const restored = restoreStyleState({ signals, overrides });
    assert.deepEqual(restored.signals, signals);
    assert.equal(restored.overrides, null);
  }
});

test("manual coordinates cannot be restored without a valid wear observation", () => {
  for (const signals of [
    [],
    [{ lookId: LOOKS[0].id, type: "inspire" }],
    [{ lookId: "deleted-look", type: "wear" }],
  ]) assert.equal(restoreStyleState({ signals, overrides: LOOKS[0].vector }).overrides, null);
  assert.deepEqual(restoreStyleState(null), { signals: [], overrides: null });
});

test("valid manual coordinates restore after sanitization and are copied independently", () => {
  const overrides = { decoration: 5, contrast: 93, structure: 82, ease: 41 };
  const restored = restoreStyleState({
    signals: [null, { lookId: LOOKS[0].id, type: "wear" }, { lookId: "unknown", type: "inspire" }],
    overrides,
  });
  assert.deepEqual(restored.signals, [{ lookId: LOOKS[0].id, type: "wear" }]);
  assert.deepEqual(restored.overrides, overrides);
  assert.notEqual(restored.overrides, overrides);
});

test("coordinate explanations follow the effective adjusted vector", () => {
  const original = { decoration: 50, contrast: 18, structure: 50, ease: 50 };
  const adjusted = { ...original, contrast: 100 };
  assert.ok(describeVector(original).some((reason) => reason.includes("配色对比") && reason.includes("柔和")));
  assert.ok(describeVector(adjusted).some((reason) => reason.includes("配色对比") && reason.includes("鲜明")));
  assert.ok(describeVector(adjusted).every((reason) => !reason.includes("偏向柔和")));
  assert.deepEqual(describeVector(null), []);
});
