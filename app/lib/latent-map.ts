/**
 * Centered PCA for display only. Axes have no named aesthetic meaning.
 * A small symmetric Jacobi eigensolver avoids fixed-start power iteration's
 * blind spots. The preference network has at most 64 hidden dimensions.
 */
export function projectLatent(points: readonly (readonly number[])[]): [number, number][] {
  if (!Array.isArray(points) || points.length > 2048) throw new Error("无效的表示向量");
  if (!points.length) return [];
  const dimension = points[0]?.length;
  if (!Number.isInteger(dimension) || dimension < 1 || dimension > 64 ||
      points.some(point => !Array.isArray(point) || point.length !== dimension || point.some(value => typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 1e6))) {
    throw new Error("无效的表示向量");
  }
  if (points.length === 1) return [[0, 0]];
  const mean = Array.from({ length: dimension }, (_, d) => points.reduce((sum, point) => sum + point[d], 0) / points.length);
  const centered: number[][] = points.map((point: readonly number[]) => point.map((value, d) => value - mean[d]));
  const covariance = Array.from({ length: dimension }, () => new Array<number>(dimension).fill(0));
  for (let p = 0; p < dimension; p++) {
    for (let q = p; q < dimension; q++) {
      const value = centered.reduce((sum, point) => sum + point[p] * point[q], 0) / points.length;
      covariance[p][q] = value;
      covariance[q][p] = value;
    }
  }
  const vectors = Array.from({ length: dimension }, (_, row) => Array.from({ length: dimension }, (_, column) => row === column ? 1 : 0) as number[]);
  const varianceScale = Math.max(...covariance.map((row, d) => Math.abs(row[d])));
  if (varianceScale < 1e-24) return points.map(() => [0, 0]);
  const tolerance = varianceScale * 1e-12;
  for (let sweep = 0; sweep < 50; sweep++) {
    let maxOffDiagonal = 0;
    for (let p = 0; p < dimension - 1; p++) {
      for (let q = p + 1; q < dimension; q++) {
        const offDiagonal = covariance[p][q];
        maxOffDiagonal = Math.max(maxOffDiagonal, Math.abs(offDiagonal));
        if (Math.abs(offDiagonal) <= tolerance) continue;
        const tau = (covariance[q][q] - covariance[p][p]) / (2 * offDiagonal);
        const tangent = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(1, tau));
        const cosine = 1 / Math.hypot(1, tangent), sine = tangent * cosine;
        covariance[p][p] -= tangent * offDiagonal;
        covariance[q][q] += tangent * offDiagonal;
        covariance[p][q] = covariance[q][p] = 0;
        for (let r = 0; r < dimension; r++) {
          if (r !== p && r !== q) {
            const rp = covariance[r][p], rq = covariance[r][q];
            covariance[r][p] = covariance[p][r] = cosine * rp - sine * rq;
            covariance[r][q] = covariance[q][r] = sine * rp + cosine * rq;
          }
          const vp = vectors[r][p], vq = vectors[r][q];
          vectors[r][p] = cosine * vp - sine * vq;
          vectors[r][q] = sine * vp + cosine * vq;
        }
      }
    }
    if (maxOffDiagonal <= tolerance) break;
  }
  const components = Array.from({ length: dimension }, (_, index) => index)
    .sort((a, b) => covariance[b][b] - covariance[a][a] || a - b).slice(0, 2);
  const axes = components.map(index => {
    if (covariance[index][index] <= tolerance) return new Array<number>(dimension).fill(0);
    const axis = vectors.map(row => row[index]);
    // Eigenvector signs are arbitrary; stabilise them for repeatable displays.
    let largest = 0;
    for (let d = 1; d < dimension; d++) if (Math.abs(axis[d]) > Math.abs(axis[largest])) largest = d;
    return axis[largest] < 0 ? axis.map(value => -value) : axis;
  });
  while (axes.length < 2) axes.push(new Array<number>(dimension).fill(0));
  return centered.map(point => [
    point.reduce((sum, value, d) => sum + value * axes[0][d], 0),
    point.reduce((sum, value, d) => sum + value * axes[1][d], 0),
  ]);
}
