import { clamp } from './util.js';

/** Sample the centripetal spline at near-uniform distances along its chords. */
function samplePen(points, width, defaultPressure) {
  const first = { ...points[0], pr: points[0].pr ?? defaultPressure, distance: 0 };
  const knots = [first];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const p = points[i], prev = knots[knots.length - 1];
    const distance = Math.hypot(p.x - prev.x, p.y - prev.y);
    if (distance < 1e-5) continue;
    length += distance;
    knots.push({ x: p.x, y: p.y, pr: p.pr ?? defaultPressure, distance: length, span: Math.sqrt(distance) });
  }
  const last = knots[knots.length - 1];
  if (length < 0.025) return { samples: [first], step: 0 };

  const segments = Math.min((knots.length - 1) * 16, Math.max(4,
    Math.ceil(length / clamp(width * 0.19, 0.65, 2.5))));
  const step = length / segments;
  const half = Math.round(Math.min(clamp(width * 2.45, 5, 34), length * 0.44) / step / 2);
  const samples = new Array(segments + 1 + 2 * half);
  const corners = new Map();
  const leg = clamp(width * 0.18, 1.5, 4);
  for (let i = 1; i < knots.length - 1; i++) {
    const a = knots[i - 1], b = knots[i], c = knots[i + 1];
    const incoming = b.distance - a.distance, outgoing = c.distance - b.distance;
    if (Math.min(incoming, outgoing) < leg) continue;
    const dot = ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) / (incoming * outgoing);
    if (dot >= 0.62) continue;
    b.corner = dot;
    const index = Math.round(b.distance / step);
    if (index > 0 && index < segments && (!corners.has(index) || dot < corners.get(index).corner)) {
      corners.set(index, b);
    }
  }
  samples[half] = first;
  samples[half + segments] = last;
  let next = 1;
  for (let i = 1; i < knots.length && next < segments; i++) {
    const b = knots[i - 1], c = knots[i];
    if (next * step >= c.distance) continue;
    const a = knots[i - 2], d = knots[i + 1];
    const dx = c.x - b.x, dy = c.y - b.y;
    // Hermite tangents with centripetal spacing. At the two endpoints the
    // adjacent chord sets the tangent, even when the first events are sparse.
    const left = a ? c.span / b.span : 0;
    const right = d ? c.span / d.span : 0;
    const acrossLeft = left / (1 + left), acrossRight = right / (1 + right);
    const bx = a ? dx + (b.x - a.x) * left - (c.x - a.x) * acrossLeft : dx;
    const by = a ? dy + (b.y - a.y) * left - (c.y - a.y) * acrossLeft : dy;
    const cx = d ? dx + (d.x - c.x) * right - (d.x - b.x) * acrossRight : dx;
    const cy = d ? dy + (d.y - c.y) * right - (d.y - b.y) * acrossRight : dy;
    const chord = c.distance - b.distance;
    for (; next < segments && next * step < c.distance; next++) {
      const u = (next * step - b.distance) / chord, v = 1 - u;
      const bend = u * u * (3 - 2 * u);
      const into = u * v * v, outOf = -u * u * v;
      samples[half + next] = {
        x: b.x + dx * bend + bx * into + cx * outOf,
        y: b.y + dy * bend + by * into + cy * outOf,
        pr: b.pr * v + c.pr * u,
      };
    }
  }
  if (!half) return { samples, step };

  // Reflect position and hold pressure to smooth right up to the two tips.
  for (let i = 1; i <= half; i++) {
    const a = samples[half + i], b = samples[half + segments - i];
    samples[half - i] = { x: 2 * first.x - a.x, y: 2 * first.y - a.y, pr: first.pr };
    samples[half + segments + i] = { x: 2 * last.x - b.x, y: 2 * last.y - b.y, pr: last.pr };
  }
  const filtered = filterPen(samples, half, width, corners);
  return { samples: filtered, step };
}

/** Two running box sums form one symmetric triangular filter in linear time. */
function filterPen(samples, half, width, corners) {
  const size = half + 1, divisor = size * size;
  const boxes = new Float64Array(size * 3);
  const origin = samples[half];
  const out = [];
  const limit = Math.max(0.5, width * 0.25);
  const protectedKnots = [...corners.keys()];
  let nextCorner = 0;
  let x = 0, y = 0, pr = 0;
  let sumX = 0, sumY = 0, sumPr = 0;
  let slot = 0;
  for (let i = 0; i < samples.length; i++) {
    const p = samples[i];
    x += p.x - origin.x; y += p.y - origin.y; pr += p.pr;
    if (i >= size) {
      const prev = samples[i - size];
      x -= prev.x - origin.x; y -= prev.y - origin.y; pr -= prev.pr;
    }
    if (i < half) continue;
    sumX += x - boxes[slot]; sumY += y - boxes[slot + 1]; sumPr += pr - boxes[slot + 2];
    boxes[slot] = x; boxes[slot + 1] = y; boxes[slot + 2] = pr;
    slot += 3;
    if (slot === boxes.length) slot = 0;
    if (i < 2 * half) continue;
    const index = i - 2 * half;
    const point = samples[i - half];
    const dx = origin.x + sumX / divisor - point.x;
    const dy = origin.y + sumY / divisor - point.y;
    const shift = dx * dx + dy * dy;
    // Limit the displacement on intentional corners.
    while (protectedKnots[nextCorner] < index) nextCorner++;
    const distance = Math.min(
      index - (protectedKnots[nextCorner - 1] ?? -Infinity),
      (protectedKnots[nextCorner] ?? Infinity) - index,
    );
    // Ease out the positional filter near a deliberate turn. Pressure still
    // follows the same filter so the protected point does not add a bump.
    const weight = Math.min(1, distance / half) * (shift > limit * limit ? limit / Math.sqrt(shift) : 1);
    const anchor = distance === 0 ? corners.get(index) : point;
    out.push({ x: anchor.x + dx * weight, y: anchor.y + dy * weight,
      pr: sumPr / divisor, corner: anchor.corner });
  }
  return out;
}

/** Append a quadratic chain with a continuous tangent at each midpoint. */
function traceSide(path, points, first, last, x, y) {
  const direction = first < last ? 1 : -1;
  for (let i = first + direction; i !== last; i += direction) {
    const a = points[i], b = points[i + direction];
    path.quadraticCurveTo(a[x], a[y], (a[x] + b[x]) / 2, (a[y] + b[y]) / 2);
  }
  path.lineTo(points[last][x], points[last][y]);
}

export function penPath(points, width, tip) {
  const brush = tip === 'brush', chisel = tip === 'chisel';
  let maxPr = 0, minPr = Infinity;
  if (!brush && !chisel) {
    for (const point of points) {
      const pr = point.pr || 0;
      maxPr = Math.max(maxPr, pr);
      minPr = Math.min(minPr, pr);
    }
  }
  const band = !brush && !chisel && (maxPr < 0.05 || maxPr - minPr <= maxPr * 0.02);
  const { samples, step } = samplePen(points, width, brush || chisel ? 0.5 : 0);
  const path = new Path2D();
  const last = samples.length - 1;
  if (band && last > 0) {
    path.moveTo(samples[0].x, samples[0].y);
    traceSide(path, samples, 0, last, 'x', 'y');
    return { band, path };
  }

  const length = step * last;
  const taper = Math.min(width * 1.8, length * 0.4);
  const entry = Math.min(width * 0.65, length * 0.25);
  const angle = -Math.PI / 4;
  const half = width / 2;
  const nibRadius = (point) => {
    if (brush || chisel) {
      const pr = clamp(point.pr, 0, 1);
      return half * (chisel ? 0.52 + 0.48 * pr : 0.12 + 0.88 * pr);
    }
    return Math.max(0.2, half * (band ? 1 : 0.42 + 0.58 * clamp(point.pr / maxPr, 0, 1)));
  };
  const stamp = (point, radius) => {
    path.moveTo(point.x + radius * (chisel ? Math.SQRT1_2 : 1),
      point.y - radius * (chisel ? Math.SQRT1_2 : 0));
    path.ellipse(point.x, point.y, radius, radius * (chisel ? 0.26 : brush ? 0.84 : 1),
      chisel ? angle : 0, 0, 2 * Math.PI, true);
    path.closePath();
  };
  if (!last) {
    stamp(samples[0], nibRadius(samples[0]));
    return { band: false, path };
  }

  const sides = samples.map((point, i) => {
    const a = samples[Math.max(0, i - 1)], b = samples[Math.min(last, i + 1)];
    let dx = b.x - a.x, dy = b.y - a.y;
    if (dx * dx + dy * dy < 1e-10) { dx = b.x - point.x; dy = b.y - point.y; }
    const norm = Math.sqrt(dx * dx + dy * dy) || 1;
    const nx = -dy / norm, ny = dx / norm;
    let radius = nibRadius(point), offset = 0;
    if (chisel) {
      const across = (nx - ny) * Math.SQRT1_2, along = (nx + ny) * (0.26 * Math.SQRT1_2);
      radius *= Math.sqrt(across * across + along * along);
    } else if (brush) {
      const finish = Math.min(1, (last - i) * step / taper);
      const begin = Math.min(1, i * step / entry);
      radius *= (0.6 + 0.4 * begin * begin * (3 - 2 * begin)) * (0.035 + 0.965 * finish * (2 - finish));
      offset = radius * (nx + ny) * (0.22 * Math.SQRT1_2);
    }
    return {
      nx, ny, radius,
      lx: point.x + nx * (radius + offset), ly: point.y + ny * (radius + offset),
      rx: point.x - nx * (radius - offset), ry: point.y - ny * (radius - offset),
    };
  });

  const cap = (i, end) => {
    const { nx, ny, radius, lx, ly, rx, ry } = sides[i];
    if (chisel || (!nx && !ny)) {
      path.lineTo(end ? rx : lx, end ? ry : ly);
      return;
    }
    const start = Math.atan2(ny, nx) + (end ? 0 : Math.PI);
    path.arc((lx + rx) / 2, (ly + ry) / 2, radius, start, start - Math.PI, true);
  };
  const run = (from, to) => {
    if (to <= from) return;
    path.moveTo(sides[from].lx, sides[from].ly);
    traceSide(path, sides, from, to, 'lx', 'ly');
    cap(to, true);
    traceSide(path, sides, to, from, 'rx', 'ry');
    cap(from, false);
    path.closePath();
  };
  let from = 0;
  for (let i = 1; i <= last; i++) {
    const a = sides[i - 1], b = sides[i];
    if (samples[i].corner < -0.8) {
      // A retraced tip can fold the two outlines together. Fill the outside
      // of the turn with the nib itself, using its full directional footprint.
      stamp(samples[i], chisel ? nibRadius(samples[i]) : b.radius);
    }
    if (a.nx * b.nx + a.ny * b.ny >= -0.3) continue;
    run(from, i - 1);
    stamp(samples[i - 1], a.radius);
    stamp(samples[i], b.radius);
    from = i;
  }
  run(from, last);
  return { band, path };
}
