// True 2:1 Age of Empires II Isometric Projection Helpers

export const ISO_X_SCALE = 0.88;
export const ISO_Y_SCALE = 0.45;

export function worldToIso(wx: number, wy: number): { ix: number; iy: number } {
  return {
    ix: (wx - wy) * ISO_X_SCALE,
    iy: (wx + wy) * ISO_Y_SCALE,
  };
}

export function isoToWorld(ix: number, iy: number): { wx: number; wy: number } {
  const a = ix / ISO_X_SCALE; // wx - wy
  const b = iy / ISO_Y_SCALE; // wx + wy
  return {
    wx: (a + b) * 0.5,
    wy: (b - a) * 0.5,
  };
}

export function getIsoWorldBounds(width: number, height: number): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  isoW: number;
  isoH: number;
  centerX: number;
  centerY: number;
} {
  const top = worldToIso(0, 0);
  const right = worldToIso(width, 0);
  const bottom = worldToIso(width, height);
  const left = worldToIso(0, height);
  const minX = left.ix;
  const maxX = right.ix;
  const minY = top.iy;
  const maxY = bottom.iy;
  return {
    minX,
    maxX,
    minY,
    maxY,
    isoW: maxX - minX,
    isoH: maxY - minY,
    centerX: (minX + maxX) * 0.5,
    centerY: (minY + maxY) * 0.5,
  };
}
