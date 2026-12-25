/* The mark: one body of liquid glass described by 40 beads.
   Every punctuation mark is the same 40 beads in a different arrangement,
   so any mark can flow into any other without a cut. Units: 1 = the head of the comma. y is up. */
(() => {
  const N = 40;

  // Sample n beads along a Catmull-Rom spine of [x, y, radius] points.
  function stroke(points, n) {
    const P = [points[0], ...points, points[points.length - 1]];
    const at = (t) => {
      const seg = Math.min(points.length - 2, Math.floor(t));
      const u = t - seg, a = P[seg], b = P[seg + 1], c = P[seg + 2], d = P[seg + 3];
      return [0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * u +
        (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u ** 3));
    };
    // Even spacing by arc length, denser where the stroke is thin.
    const M = 400, acc = [0];
    let prev = at(0);
    for (let i = 1; i <= M; i++) {
      const q = at((i / M) * (points.length - 1) * 0.99999);
      acc.push(acc[i - 1] + Math.hypot(q[0] - prev[0], q[1] - prev[1]) / Math.max(0.1, q[2]) ** 0.6);
      prev = q;
    }
    const out = [];
    for (let i = 0, j = 0; i < n; i++) {
      const want = n === 1 ? 0 : (i / (n - 1)) * acc[M];
      while (j < M && acc[j] < want) j++;
      const [x, y, r] = at((j / M) * (points.length - 1) * 0.99999);
      out.push([x, y, Math.max(0.02, r)]);
    }
    return out;
  }
  const dot = (x, y, r, n) => Array.from({ length: n }, () => [x, y, r]);
  const move = (beads, x, y, s = 1, turn = 0) => {
    const c = Math.cos(turn), k = Math.sin(turn);
    return beads.map(([a, b, r]) => [x + s * (a * c - b * k), y + s * (a * k + b * c), r * s]);
  };

  const commaPath = [[0, 0.46, 0.66], [0.06, 0.32, 0.62], [0.16, 0.08, 0.5], [0.25, -0.2, 0.37], [0.25, -0.52, 0.255], [0.13, -0.84, 0.165], [-0.09, -1.1, 0.1], [-0.36, -1.29, 0.05]];
  const comma = stroke(commaPath, N);
  const half = stroke(commaPath, N / 2);

  const shapes = {
    comma,
    apostrophe: comma,
    slash: stroke([[0.46, 1.3, 0.25], [0, 0, 0.27], [-0.46, -1.3, 0.25]], N),
    equals: [...stroke([[-0.86, 0.4, 0.25], [0.86, 0.4, 0.25]], N / 2), ...stroke([[-0.86, -0.4, 0.25], [0.86, -0.4, 0.25]], N / 2)],
    // Opening quotes: two commas, turned over.
    quotes: [...move(half, -0.74, 0, 0.84, Math.PI), ...move(half, 0.74, 0, 0.84, Math.PI)],
    question: [...stroke([[-0.62, 0.72, 0.25], [-0.42, 1.14, 0.25], [0.06, 1.32, 0.27], [0.54, 1.06, 0.3], [0.56, 0.58, 0.29], [0.18, 0.2, 0.24], [0.02, -0.26, 0.17]], 30), ...dot(0.02, -1.0, 0.33, 10)],
    period: dot(0, 0, 0.6, N),
    colon: [...dot(0, 0.66, 0.46, N / 2), ...dot(0, -0.66, 0.46, N / 2)],
  };

  const flat = (beads) => new Float32Array(beads.flat());
  const marks = {};
  for (const k in shapes) marks[k] = flat(shapes[k]);

  // Drops at arbitrary places, used where the page's own layout decides (pricing).
  const drops = (list) => {
    const each = Math.floor(N / list.length), beads = [];
    list.forEach(([x, y, r], i) => beads.push(...dot(x, y, r, i === list.length - 1 ? N - each * i : each)));
    return flat(beads);
  };

  window.CN = { N, marks, drops };
})();
