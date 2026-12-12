/**
 * Own the sample requirements and model-comparison bounds.
 *
 * Takes: No runtime input.
 * Returns: Frozen evaluationPolicy constants.
 * Expected: Keep model choices deterministic and bound numeric work.
 */
export const evaluationPolicy = Object.freeze({
  minimumRows: 50,
  minimumClassRows: 10,
  folds: 5,
  seed: 31_987,
  lambda: 1,
  iterations: 160,
  maximumFeatures: 32,
  maximumMagnitude: 1e12,
});
