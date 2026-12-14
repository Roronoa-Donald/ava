/**
 * Procedural bust for the guide hologram: Ava, an original character. No model
 * file, no scan and no likeness of a real person: every point is computed here.
 *
 * Her proportions follow the facial-attractiveness research rather than taste:
 * - Pallett, Link & Lee (2010): the eye-to-mouth distance is about 36% of face
 *   length (hairline to chin) and the distance between the pupils about 46% of
 *   face width. Both match an average face.
 * - Averageness and femininity predict attractiveness more reliably than
 *   symmetry, so the features are average in size and placement, with a softer,
 *   narrower jaw and chin, slightly larger eyes and fuller lips.
 *
 * Each vertex is [x, y, z, light, kind]; kind is 0 skin, 1 eye, 2 hair.
 */
const gauss = (x: number, y: number, cx: number, cy: number, sx: number, sy: number) =>
  Math.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2));
const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Landmarks. The eyes and mouth also drive the shader's blink and speech.
const EYE_X = 0.22;
const EYE_Y = 0.205; // set lower than the research average, by choice
const MOUTH_Y = -0.187;
const CHIN_Y = -0.44;
const FACE_LENGTH = (0.25 - MOUTH_Y) / 0.36; // from the 36% ratio, before the eyes were lowered
const HAIRLINE_Y = CHIN_Y + FACE_LENGTH;
const FACE_HALF = EYE_X / 0.46; // pupils apart = 46% of face width
const SKULL = 0.64; // crown height above the cheekbones

/** Half-width of the head at height y: a rounded skull, a soft tapering jaw. */
const headWidth = (y: number) => {
  if (y > 0.3) return FACE_HALF * 1.04 * Math.sqrt(Math.max(0, 1 - ((y - 0.3) / SKULL) ** 2));
  const s = (0.3 - y) / (0.3 - CHIN_Y);
  return FACE_HALF * (1 + 0.04 * smooth(0, 0.15, s)) * Math.max(0, 1 - 0.05 * s - 0.3 * s ** 4 - 0.27 * s ** 10);
};

/** Features added on top of the skull, in front-facing depth. */
const relief = (x: number, y: number) => {
  const ax = Math.abs(x);
  // Nose profile: a soft dip between the eyes, a gently scooped bridge, a
  // rounded, slightly lifted tip, and a base that widens towards the nostrils.
  const along = smooth(0.3, 0.005, y);
  const bridgeH = 0.018 + 0.052 * along ** 1.7 - 0.006 * gauss(0, y, 0, 0.255, 1, 0.03);
  const bridgeW = 0.034 + 0.022 * along;
  const nose =
    bridgeH * Math.exp(-((x / bridgeW) ** 2)) * smooth(0.33, 0.28, y) * smooth(-0.022, 0.01, y) +
    0.034 * gauss(x, y, 0, 0.012, 0.038, 0.03) +
    0.022 * gauss(ax, y, 0.044, -0.004, 0.028, 0.02);
  return (
    nose +
    0.024 * gauss(ax, y, 0.048, 0.005, 0.032, 0.024) -
    0.11 * gauss(ax, y, EYE_X, EYE_Y, 0.14, 0.095) +
    0.07 * gauss(ax, y, EYE_X, EYE_Y, 0.115, 0.068) +
    0.04 * gauss(ax, y, 0.2, 0.38, 0.15, 0.04) +
    0.065 * gauss(ax, y, 0.27, 0.06, 0.13, 0.11) -
    0.035 * gauss(ax, y, 0.25, -0.17, 0.1, 0.11) +
    0.075 * gauss(x, y, 0, -0.15, 0.118, 0.032) +
    0.1 * gauss(x, y, 0, -0.228, 0.104, 0.04) -
    0.04 * gauss(x, y, 0, MOUTH_Y, 0.12, 0.012) +
    0.045 * gauss(x, y, 0, -0.38, 0.13, 0.06)
  );
};

const faceDepth = (x: number, y: number) => {
  const w = headWidth(y);
  const k = 1 - (x / Math.max(w, 1e-3)) ** 2;
  if (k <= 0) return -0.2;
  // Above the cheekbones the depth shrinks with the width, so the skull domes.
  const dome = y > 0.3 ? Math.sqrt(Math.max(0, 1 - ((y - 0.3) / SKULL) ** 2)) : 1;
  return 0.58 * Math.sqrt(k) * dome * (0.72 + 0.28 * smooth(-0.5, 0.2, y)) + relief(x, y) * Math.sqrt(k);
};

const line = (d: number, width: number) => Math.exp(-((d / width) ** 2));

// Eye opening (an almond with an upward outer tilt) and where she is looking.
const EYE_HALF = 0.102;
const IRIS_R = 0.056;
const GAZE_X = -0.012;
const GAZE_Y = 0.014; // looking up slightly from under a heavy lid
/** Upper and lower lid heights at a distance dx from the eye centre (positive = outward). */
const lids = (dx: number) => {
  const c = Math.cos((Math.PI / 2) * Math.min(1, Math.abs(dx) / EYE_HALF));
  return { c, upper: EYE_Y + 0.003 + 0.05 * c + 0.09 * dx, lower: EYE_Y - 0.006 - 0.036 * c + 0.05 * dx };
};

/**
 * The face drawn in light: what each point adds, and how much it is dimmed.
 * Lines are distances to a curve, so features stay crisp at any density.
 */
const features = (x: number, y: number) => {
  const ax = Math.abs(x);
  const dx = ax - EYE_X;
  let add = 0;
  let mul = 1;

  // Almond eyes with a slight upward tilt at the outer corner: a strong upper
  // lid line that runs into a winged flick, a soft lower lid, a bright inner
  // corner, and the eye itself kept dark so the iris reads.
  const half = EYE_HALF;
  if (Math.abs(dx) < half) {
    const { c, upper, lower } = lids(dx);
    add += 1.0 * line(y - upper, 0.0055) * (0.55 + 0.45 * smooth(-half, 0, dx));
    add += 0.4 * line(y - lower, 0.006);
    add += 0.16 * line(y - (upper + 0.036 - 0.008 * c), 0.006);
    if (y < upper - 0.004 && y > lower + 0.003) {
      // Whites of the eye stay soft; the iris area darker; the pupil a hole.
      const px = x - Math.sign(x) * EYE_X - GAZE_X;
      const d = Math.hypot(px, y - EYE_Y - GAZE_Y);
      mul *= 0.55 - 0.3 * smooth(IRIS_R * 1.05, IRIS_R * 0.9, d);
      mul *= 1 - 0.95 * smooth(IRIS_R * 0.45, IRIS_R * 0.3, d);
    }
  }
  add += 0.45 * gauss(dx, y, -half + 0.004, EYE_Y - 0.002, 0.008, 0.007);
  const wingStart = EYE_X + half - 0.006;
  if (ax > wingStart && ax < wingStart + 0.06) {
    const t = (ax - wingStart) / 0.06;
    add += 0.95 * line(y - (EYE_Y + 0.005 + 0.09 * half + 0.035 * t), 0.006 * (1 - 0.7 * t));
  }

  // Smoky shadow: deepest along the lid and swept up into the outer corner,
  // with a soft smudge under the lower lash line.
  mul *= 1 - 0.38 * gauss(dx, y, 0.025, EYE_Y + 0.05, 0.11, 0.035) - 0.22 * gauss(dx, y, 0.09, EYE_Y + 0.03, 0.05, 0.05);
  mul *= 1 - 0.18 * gauss(dx, y, 0.01, EYE_Y - 0.05, 0.08, 0.012);

  // Brows: tapered, rising to an arch two thirds out.
  if (ax > 0.095 && ax < 0.33) {
    const u = (ax - 0.095) / 0.235;
    const browY = 0.335 + 0.055 * Math.sin(Math.min(u / 0.66, 1) * (Math.PI / 2)) - 0.06 * smooth(0.66, 1, u);
    add += 0.55 * line(y - browY, 0.0105 * (1 - 0.55 * u)) * smooth(0, 0.18, u) * smooth(1, 0.9, u);
  }

  // Nose: a narrow bridge highlight, a lit tip, the curve of each nostril wing
  // and dark nostrils.
  const alongL = smooth(0.26, 0.02, y);
  add += (0.16 + 0.14 * alongL) * line(x - 0.004, 0.005 + 0.007 * alongL) * smooth(0.27, 0.2, y) * smooth(0.01, 0.05, y);
  // The shadow side of the nose.
  mul *= 1 - 0.16 * line(ax - (0.026 + 0.018 * alongL), 0.012) * smooth(0.2, 0.08, y) * smooth(-0.01, 0.03, y);
  add += 0.34 * gauss(x, y, 0.004, 0.014, 0.022, 0.017);
  mul *= 1 - 0.25 * gauss(x, y, 0, -0.012, 0.012, 0.007);
  const wingD = Math.hypot(ax - 0.043, (y + 0.006) / 0.85);
  add += 0.12 * line(wingD - 0.02, 0.004) * smooth(0.034, 0.046, ax) * smooth(0.02, -0.005, y);
  mul *= 1 - 0.75 * gauss(ax, y, 0.029, -0.022, 0.012, 0.007);
  // Philtrum ridges.
  add += 0.16 * line(ax - 0.015, 0.005) * smooth(-0.03, -0.05, y) * smooth(-0.135, -0.12, y);

  // Lips: a cupid's bow outline, a full lower lip with a gloss highlight, soft
  // dark corners, and a parted line between them.
  const bow = -0.128 + 0.009 * Math.exp(-(((ax - 0.034) / 0.018) ** 2)) - 0.006 * Math.exp(-((x / 0.012) ** 2));
  const lipMask = smooth(0.105, 0.075, ax);
  add += 0.7 * line(y - bow, 0.0065) * lipMask;
  add += 0.45 * line(y - (-0.258 + 2.2 * x * x), 0.007) * lipMask;
  add += (0.48 * gauss(x, y, 0, -0.152, 0.095, 0.02) + 0.7 * gauss(x, y, 0, -0.228, 0.085, 0.03)) * 1.15;
  add += 0.75 * gauss(x, y, 0.008, -0.218, 0.036, 0.01);
  mul *= 1 - 0.6 * gauss(ax, y, 0.1, MOUTH_Y, 0.016, 0.014);
  const parted = 1 - 0.9 * line(y - MOUTH_Y, 0.009) * smooth(0.1, 0.055, ax);
  mul *= parted;

  // Cheekbones lit along a rising line, with a soft contour shadow beneath.
  add += 0.46 * line(y - (0.1 + 0.28 * (ax - 0.22)), 0.028) * gauss(ax, 0, 0.29, 0, 0.075, 1);
  mul *= 1 - 0.38 * line(y - (-0.03 + 0.4 * (ax - 0.2)), 0.04) * smooth(0.17, 0.26, ax);
  // A defined jawline catching the light, and a lit chin.
  add += 0.3 * line(ax - headWidth(y) * 0.88, 0.018) * smooth(0.05, -0.12, y) * smooth(CHIN_Y - 0.01, CHIN_Y + 0.08, y);
  add += 0.2 * gauss(x, y, 0, -0.37, 0.07, 0.035);

  return { add, mul, parted };
};

export const buildHologram = () => {
  const out: number[] = [];
  const push = (x: number, y: number, z: number, light: number, kind: number) => out.push(x, y, z, light, kind);

  // Face: dense horizontal scan rows, shaded from the surface slope.
  for (let y = CHIN_Y; y < 0.3 + SKULL; y += y < 0.45 ? 0.0072 : 0.0095) {
    const w = headWidth(y);
    const cols = y < 0.45 ? 170 : 130;
    for (let i = 0; i <= cols; i++) {
      const x = w * Math.sin((i / cols - 0.5) * Math.PI * 0.98);
      const z = faceDepth(x, y);
      const e = 0.012;
      const nx = -(faceDepth(x + e, y) - faceDepth(x - e, y)) / (2 * e);
      const ny = -(faceDepth(x, y + e) - faceDepth(x, y - e)) / (2 * e);
      const len = Math.hypot(nx, ny, 1);
      const key = Math.max(0, (nx * -0.5 + ny * 0.45 + 0.74) / len);
      const rim = (1 - 1 / len) ** 3;
      const ax = Math.abs(x);
      const hairline = smooth(HAIRLINE_Y + 0.07, HAIRLINE_Y - 0.07, y + 0.3 * (ax / FACE_HALF) ** 2);
      const f = features(x, y);
      push(x, y, z * (1 - 0.02 * (1 - f.parted)), (0.07 + key ** 1.35 + rim * 0.35 + f.add) * f.mul * hairline, 0);
      // Above the hairline the skull becomes hair, combed out from a centre parting.
      if (hairline < 0.95) {
        const comb = 0.45 + 0.75 * Math.abs(Math.sin((x / Math.max(w, 0.05)) * 24 + y * 6));
        const parting = smooth(0.0, 0.025, ax);
        push(x * 1.04, y + 0.01, z + 0.03, (1 - hairline) * comb * (0.35 + 0.65 * parting), 2);
        push(x * 1.06, y + 0.005, z + 0.045, (1 - hairline) * comb * 0.7 * parting, 2);
      }
    }
  }

  // A slender neck into bare, sloping shoulders, with the collarbones lit.
  for (let y = -1.35; y < -0.28; y += 0.014) {
    const w = 0.18 + 0.86 * smooth(-0.8, -1.34, y);
    const d = 0.19 + 0.1 * smooth(-0.8, -1.3, y);
    for (let i = 0; i <= 110; i++) {
      const a = (i / 110 - 0.5) * Math.PI;
      const x = w * Math.sin(a);
      const z = d * Math.cos(a) - 0.02;
      const key = Math.max(0, -0.45 * Math.sin(a) + 0.7 * Math.cos(a));
      const collar = 0.65 * line(y - (-0.98 + 0.08 * Math.abs(x) - 0.25 * (Math.abs(x) - 0.25) ** 2), 0.014) * smooth(0.05, 0.12, Math.abs(x)) * smooth(0.55, 0.42, Math.abs(x));
      const notch = 0.35 * gauss(x, y, 0, -1.02, 0.03, 0.03);
      push(x, y, z, (0.05 + 0.42 * key ** 1.5 + collar - notch + 0.3 * Math.abs(Math.sin(a)) ** 10) * smooth(-1.35, -0.9, y) * smooth(-0.26, -0.5, y), 0);
    }
  }

  // Hair: long, glossy S-waves past the shoulders, with volume at the crown and
  // layered ends that flick outward. Parted so it frames the face.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let s = 0; s < 1700; s++) {
    const side = rnd() < 0.5 ? -1 : 1;
    const azimuth = s % 3 ? 1.05 + rnd() * 1.6 : rnd() * Math.PI;
    const front = azimuth < 1.05;
    const end = front ? HAIRLINE_Y - 0.04 + 0.12 * Math.cos(azimuth * 1.4) - 0.18 * smooth(0.6, 1.05, azimuth) : -0.82 - rnd() * 0.55;
    const glow = 0.1 + rnd() ** 3 * 0.8;
    const phase = rnd() * Math.PI * 2;
    // Each strand starts on a centre parting, then falls over the skull.
    const startY = 0.3 + SKULL + 0.05 - 0.12 * (1 - Math.cos(azimuth)) * 0.5;
    for (let t = 0; t <= 1; t += front ? 0.03 : 0.009) {
      const y = startY + (end - startY) * (1 - Math.cos((t * Math.PI) / 2));
      const crown = y > 0.3 ? Math.sqrt(Math.max(0, 1 - ((y - 0.3) / (SKULL + 0.07)) ** 2)) : 1;
      const r = Math.max(0.04 + 0.05 * t, (FACE_HALF * 1.04 + 0.11) * crown) + 0.12 * smooth(0.25, -0.2, y) + 0.18 * smooth(-0.55, -1.15, y) + 0.045 * Math.sin(phase * 3 + s);
      const waveA = front ? 0 : 0.055 * smooth(0.35, -0.05, y);
      const wave = waveA * Math.sin(y * 7 + phase * 0.25 + s * 0.002);
      const flick = front ? 0 : 0.08 * smooth(0.82, 1, t) * (0.5 + 0.5 * Math.sin(phase));
      const sheen = 0.6 + 0.65 * Math.sin(y * 7 + phase * 0.25 + 1.2) ** 2;
      push(side * (r * Math.sin(azimuth) + wave + flick), y + 0.035 * smooth(0.9, 1, t), r * 0.96 * Math.cos(azimuth) - 0.05 + 0.03 * Math.cos(y * 7 + phase * 0.25) * waveA * 10, glow * sheen * (0.35 + 0.65 * smooth(1.02, 0.8, t)), 2);
    }
  }

  // Curtain sections: from the parting they sweep out over the forehead corners,
  // then fall past the cheeks to below the shoulders, framing the face.
  for (let s = 0; s < 440; s++) {
    const side = s % 2 ? 1 : -1;
    const spread = 0.38 + rnd() * 0.12;
    const end = -0.6 - rnd() * 0.7;
    const glow = 0.15 + rnd() ** 2 * 0.85;
    const phase = rnd() * Math.PI * 2;
    const top = 0.3 + SKULL - 0.02;
    for (let t = 0; t <= 1; t += 0.008) {
      const y = top + (end - top) * t;
      const out = 0.02 + spread * smooth(0, 0.2, t) + 0.05 * smooth(0.45, 0.9, t);
      const x = side * (out + 0.04 * Math.sin(y * 7 + phase * 0.25) * smooth(0.3, 0.6, t) + 0.07 * smooth(0.85, 1, t));
      // Lie on the skull, then hang just outside the cheeks.
      const shell = Math.max(headWidth(Math.max(y, 0.3)), headWidth(y)) + 0.045;
      const ax = Math.min(Math.abs(x), shell);
      const onSkull = Math.sqrt(Math.max(0, shell ** 2 - ax ** 2)) * (y > 0.3 ? 1 : 0.6);
      const k = smooth(0.2, 0.42, y);
      const z = faceDepth(0, Math.max(y, 0.3)) * (onSkull / shell) * k + onSkull * 0.6 * (1 - k) + 0.03 - 0.12 * smooth(-0.4, -0.9, y);
      push(x, y + 0.03 * smooth(0.9, 1, t), z, glow * (0.6 + 0.6 * Math.sin(y * 7 + phase * 0.25 + 1.2) ** 2) * (0.4 + 0.6 * smooth(1, 0.75, t)), 2);
    }
  }

  // Back layer: long waves falling behind the head and neck, widening towards
  // the bottom, so the space behind her is filled with hair.
  for (let n = 0; n < 1100; n++) {
    const x0 = (rnd() * 2 - 1) * (FACE_HALF + 0.16);
    const depth = -0.18 - rnd() * 0.22;
    const end = -1.05 - rnd() * 0.45;
    const phase = rnd() * Math.PI * 2;
    const glow = 0.12 + rnd() ** 2 * 0.55;
    const start = 0.3 + SKULL * Math.sqrt(Math.max(0, 1 - (x0 / (FACE_HALF + 0.2)) ** 2)) - 0.04;
    for (let t = 0; t <= 1; t += 0.01) {
      const y = start + (end - start) * t;
      const spread = 1 + 0.55 * smooth(0.2, -1.0, y);
      const wave = 0.05 * Math.sin(y * 7 + phase * 0.25 + 0.6) * smooth(0.35, -0.1, y);
      const x = x0 * spread + Math.sign(x0 || 1) * wave;
      const sheen = 0.6 + 0.6 * Math.sin(y * 7 + phase * 0.25 + 1.2) ** 2;
      push(x, y, depth - 0.06 * smooth(0, -1, y), glow * sheen * smooth(-1.5, -1.2, y) * (0.5 + 0.5 * smooth(1, 0.7, t)), 2);
    }
  }

  // Crown: a full layer over the whole top of the head, falling from the
  // parting, so no part of the skull shows through.
  for (let n = 0; n < 3800; n++) {
    const azimuth = (rnd() * 2 - 1) * Math.PI;
    const y = 0.42 + rnd() ** 0.7 * (SKULL - 0.1);
    const front = Math.abs(azimuth) < 0.9;
    if (front && y < HAIRLINE_Y - 0.02 + 0.25 * (Math.abs(azimuth) / 0.9) ** 2) continue;
    const shell = headWidth(y) + 0.05 + 0.02 * rnd();
    const lift = faceDepth(0, y) / Math.max(headWidth(0.3), 1e-3);
    const x = shell * Math.sin(azimuth);
    const z = shell * Math.cos(azimuth) * (Math.cos(azimuth) > 0 ? lift : 0.95) - 0.04;
    const parting = smooth(0, 0.08, Math.abs(Math.sin(azimuth)));
    push(x, y, z, (0.18 + rnd() ** 2 * 0.6) * (0.4 + 0.6 * parting), 2);
  }

  // Eyes: a dark pupil, iris fibres radiating out to a darker outer ring, and
  // a bright catchlight. The lids cover the top and bottom of the iris.
  for (const side of [-1, 1]) {
    const cx = side * EYE_X + GAZE_X;
    const cy = EYE_Y + GAZE_Y;
    const visible = (x: number, y: number) => {
      const { upper, lower } = lids(side * (x - side * EYE_X));
      return y < upper - 0.006 && y > lower + 0.004;
    };
    // kind 1.0-1.4 carries the distance from the pupil, so the shader can colour the iris.
    const put = (x: number, y: number, light: number, out = 0) => {
      if (visible(x, y)) push(x, y, faceDepth(x, y) + 0.016, light, 1 + 0.4 * out);
    };
    for (let k = 0; k < 90; k++) {
      const a = (k / 90) * Math.PI * 2;
      const wobble = 0.08 * Math.sin(k * 2.7);
      const fibre = 0.12 + 0.2 * Math.abs(Math.sin(k * 1.9));
      for (let u = 0.32; u <= 0.92; u += 0.06) {
        const rr = IRIS_R * u;
        put(cx + Math.cos(a + wobble * u) * rr, cy + Math.sin(a + wobble * u) * rr, fibre * (0.28 + 0.4 * u), u);
      }
    }
    for (let k = 0; k < 64; k++) {
      const a = (k / 64) * Math.PI * 2;
      put(cx + Math.cos(a) * IRIS_R, cy + Math.sin(a) * IRIS_R, 0.3, 1);
      put(cx + Math.cos(a) * IRIS_R * 0.32, cy + Math.sin(a) * IRIS_R * 0.32, 0.16);
    }
    for (let k = 0; k < 18; k++) {
      const a = (k / 18) * Math.PI * 2;
      for (const rr of [0.002, 0.0045]) put(cx - IRIS_R * 0.32 + Math.cos(a) * rr, cy + IRIS_R * 0.34 + Math.sin(a) * rr, 1.25);
    }
  }
  // Lashes: fine strokes from the upper lid, longest at the outer corner.
  for (const side of [-1, 1]) {
    for (let k = 0; k <= 34; k++) {
      const dx = -EYE_HALF + (k / 34) * EYE_HALF * 2.1;
      const { upper } = lids(Math.min(dx, EYE_HALF));
      const len = 0.012 + 0.03 * smooth(-EYE_HALF, EYE_HALF * 1.1, dx);
      const lean = 0.35 + 0.9 * smooth(-0.02, EYE_HALF * 1.1, dx);
      for (let t = 0; t <= 1; t += 0.2) {
        const lx = side * (EYE_X + dx + lean * len * t * 0.8);
        const ly = upper + len * t * (1 - 0.25 * t);
        push(lx, ly, faceDepth(lx, Math.min(ly, 0.3)) + 0.02 + 0.015 * t, 0.55 * (1 - 0.4 * t), 0);
      }
    }
  }

  return new Float32Array(out);
};
