/**
 * Browsers and Node may round Math.sin, cos, atan2 and hypot differently in the last digit, which is
 * enough to turn a replay into a different match. These use only + - * / and Math.sqrt, whose results
 * the language standard fixes exactly. Game rules must use these; drawing code need not.
 */

// Pi/2 split in two, so subtracting multiples of it keeps full precision
const HALF_PI_HI = 1.5707963267341256;
const HALF_PI_LO = 6.077100506506192e-11;

/** sin for |x| <= pi/4 */
function sinSmall(x: number): number {
  const z = x * x;
  let sum = 1;
  for (let k = 16; k >= 2; k -= 2) sum = 1 - (sum * z) / (k * (k + 1));
  return x * sum;
}

/** cos for |x| <= pi/4 */
function cosSmall(x: number): number {
  const z = x * x;
  let sum = 1;
  for (let k = 17; k >= 1; k -= 2) sum = 1 - (sum * z) / (k * (k + 1));
  return sum;
}

function sinQuarter(x: number, shift: number): number {
  const n = Math.round(x / (Math.PI / 2));
  const r = x - n * HALF_PI_HI - n * HALF_PI_LO;
  const quadrant = (((n + shift) % 4) + 4) % 4;
  const value = quadrant % 2 === 0 ? sinSmall(r) : cosSmall(r);
  return quadrant < 2 ? value : -value;
}

export function sin(x: number): number {
  return sinQuarter(x, 0);
}

export function cos(x: number): number {
  return sinQuarter(x, 1);
}

export function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

/** atan for 0 <= x <= 1 */
function atanUnit(x: number): number {
  // Halving the angle twice makes the series below converge quickly
  let t = x / (1 + Math.sqrt(1 + x * x));
  t = t / (1 + Math.sqrt(1 + t * t));
  const z = t * t;
  let sum = 0;
  for (let k = 25; k >= 1; k -= 2) sum = 1 / k - sum * z;
  return 4 * t * sum;
}

export function atan2(y: number, x: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (ax === 0 && ay === 0) return 0;
  let angle = ay <= ax ? atanUnit(ay / ax) : Math.PI / 2 - atanUnit(ax / ay);
  if (x < 0) angle = Math.PI - angle;
  return y < 0 ? -angle : angle;
}
