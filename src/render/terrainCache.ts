import { createRng } from '../engine/rng';
import { WorldState } from '../engine/types';
import { getIsoWorldBounds, worldToIso } from './isoMath';

export interface TerrainCache {
  seedNumber: number;
  canvas: HTMLCanvasElement;
  originX: number; // isoX corresponding to canvas x=0
  originY: number; // isoY corresponding to canvas y=0
  scale: number; // pixels per iso unit on the offscreen cache
}

export function buildTerrainCache(world: WorldState): TerrainCache {
  const bounds = getIsoWorldBounds(world.width, world.height);
  const pad = 90;
  // Cap cache canvas cleanly around ~2600px wide so it stays razor sharp & GPU-friendly
  const totalIsoW = bounds.isoW + pad * 2;
  const totalIsoH = bounds.isoH + pad * 2 + 40; // extra bottom room for earth cliff bevel
  const scale = Math.min(1.0, 2400 / totalIsoW);

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(totalIsoW * scale);
  canvas.height = Math.ceil(totalIsoH * scale);
  const ctx = canvas.getContext('2d')!;

  const originX = bounds.minX - pad;
  const originY = bounds.minY - pad;

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-originX, -originY);

  const top = worldToIso(0, 0);
  const right = worldToIso(world.width, 0);
  const bottom = worldToIso(world.width, world.height);
  const left = worldToIso(0, world.height);

  // 1. Classic AoE II 3D Earth-Slab Tabletop Cliff Borders (lower-left & lower-right)
  const cliffDepth = 26;
  ctx.fillStyle = '#3d2e1e';
  ctx.beginPath();
  ctx.moveTo(left.ix, left.iy);
  ctx.lineTo(bottom.ix, bottom.iy);
  ctx.lineTo(bottom.ix, bottom.iy + cliffDepth);
  ctx.lineTo(left.ix, left.iy + cliffDepth);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#2a1f14';
  ctx.beginPath();
  ctx.moveTo(bottom.ix, bottom.iy);
  ctx.lineTo(right.ix, right.iy);
  ctx.lineTo(right.ix, right.iy + cliffDepth);
  ctx.lineTo(bottom.ix, bottom.iy + cliffDepth);
  ctx.closePath();
  ctx.fill();

  // 2. Clip to Isometric Diamond Surface
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(top.ix, top.iy);
  ctx.lineTo(right.ix, right.iy);
  ctx.lineTo(bottom.ix, bottom.iy);
  ctx.lineTo(left.ix, left.iy);
  ctx.closePath();
  ctx.clip();

  // Lush Painterly Age of Empires II Base Grass Gradient
  const bgGrad = ctx.createRadialGradient(
    bounds.centerX,
    bounds.centerY,
    60,
    bounds.centerX,
    bounds.centerY,
    bounds.isoW * 0.56
  );
  bgGrad.addColorStop(0, '#5a7a3a');
  bgGrad.addColorStop(0.55, '#4b6b31');
  bgGrad.addColorStop(1, '#395426');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(bounds.minX - 20, bounds.minY - 20, bounds.isoW + 40, bounds.isoH + 40);

  // Organic Mottled Meadow Patches (eliminates flat digital look!)
  const rng = createRng((world.seedNumber ^ 0x51a7b3) >>> 0);
  const patchPalette = [
    'rgba(118, 146, 62, 0.24)',
    'rgba(74, 107, 42, 0.26)',
    'rgba(148, 134, 72, 0.16)',
    'rgba(55, 84, 34, 0.22)',
  ];
  for (let i = 0; i < 160; i++) {
    const wx = rng.range(0, world.width);
    const wy = rng.range(0, world.height);
    const p = worldToIso(wx, wy);
    const rx = rng.range(48, 155);
    const ry = rx * 0.52;
    ctx.fillStyle = rng.pick(patchPalette);
    ctx.beginPath();
    ctx.ellipse(p.ix, p.iy, rx, ry, rng.range(-0.3, 0.3), 0, Math.PI * 2);
    ctx.fill();
  }

  // Warm Dirt Clearings around each Empire's Town Center & Mid-Map Crossroads
  const dirtSpots = [
    ...world.players.map((pl) => ({ x: pl.baseCenter.x, y: pl.baseCenter.y, r: 120 })),
    { x: world.width * 0.5, y: world.height * 0.5, r: world.config.mapType === 'gold_rush' ? 165 : 95 },
  ];
  for (const spot of dirtSpots) {
    const p = worldToIso(spot.x, spot.y);
    const dg = ctx.createRadialGradient(p.ix, p.iy, 8, p.ix, p.iy, spot.r * 1.15);
    dg.addColorStop(0, 'rgba(139, 114, 73, 0.58)');
    dg.addColorStop(0.6, 'rgba(122, 102, 64, 0.28)');
    dg.addColorStop(1, 'rgba(122, 102, 64, 0)');
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.ellipse(p.ix, p.iy, spot.r * 1.25, spot.r * 0.65, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle dirt footpaths radiating from each empire toward center
  ctx.strokeStyle = 'rgba(136, 112, 72, 0.24)';
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  const midIso = worldToIso(world.width * 0.5, world.height * 0.5);
  for (const pl of world.players) {
    const bp = worldToIso(pl.baseCenter.x, pl.baseCenter.y);
    ctx.beginPath();
    ctx.moveTo(bp.ix, bp.iy);
    ctx.quadraticCurveTo(
      (bp.ix + midIso.ix) * 0.5 + rng.range(-35, 35),
      (bp.iy + midIso.iy) * 0.5 + rng.range(-20, 20),
      midIso.ix,
      midIso.iy
    );
    ctx.stroke();
  }

  // 3. Isometric Terrain Cells: Hills, Rivers & Timber Bridges
  const cellW = world.width / world.fogCols;
  const cellH = world.height / world.fogRows;

  const drawIsoCell = (c: number, r: number, fill: string, stroke?: string) => {
    const p0 = worldToIso(c * cellW, r * cellH);
    const p1 = worldToIso((c + 1) * cellW, r * cellH);
    const p2 = worldToIso((c + 1) * cellW, (r + 1) * cellH);
    const p3 = worldToIso(c * cellW, (r + 1) * cellH);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(p0.ix, p0.iy);
    ctx.lineTo(p1.ix, p1.iy);
    ctx.lineTo(p2.ix, p2.iy);
    ctx.lineTo(p3.ix, p3.iy);
    ctx.closePath();
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  };

  // Pass A: Hills & Sandy Riverbanks underneath water
  for (let r = 0; r < world.fogRows; r++) {
    for (let c = 0; c < world.fogCols; c++) {
      const t = world.terrain[r * world.fogCols + c];
      if (t === 1) {
        drawIsoCell(c, r, 'rgba(148, 178, 86, 0.2)', 'rgba(182, 206, 114, 0.1)');
      } else if (t === 2) {
        const pCenter = worldToIso((c + 0.5) * cellW, (r + 0.5) * cellH);
        ctx.fillStyle = 'rgba(184, 158, 106, 0.62)';
        ctx.beginPath();
        ctx.ellipse(pCenter.ix, pCenter.iy, cellW * 1.05, cellH * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Pass B: Continuous Deep River Water & Wooden Bridges on top of sandbanks
  for (let r = 0; r < world.fogRows; r++) {
    for (let c = 0; c < world.fogCols; c++) {
      const t = world.terrain[r * world.fogCols + c];
      if (t === 2) {
        // Seamless deep river water
        const p0 = worldToIso(c * cellW - 1, r * cellH - 1);
        const p1 = worldToIso((c + 1) * cellW + 1, r * cellH - 1);
        const p2 = worldToIso((c + 1) * cellW + 1, (r + 1) * cellH + 1);
        const p3 = worldToIso(c * cellW - 1, (r + 1) * cellH + 1);
        ctx.fillStyle = '#1b5878';
        ctx.beginPath();
        ctx.moveTo(p0.ix, p0.iy);
        ctx.lineTo(p1.ix, p1.iy);
        ctx.lineTo(p2.ix, p2.iy);
        ctx.lineTo(p3.ix, p3.iy);
        ctx.closePath();
        ctx.fill();
      } else if (t === 3) {
        // Fordable wooden plank bridge / cobblestone crossing
        drawIsoCell(c, r, '#8b6e4b', '#523c24');
      }
    }
  }

  // Water wave glints on river tiles
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.35)';
  ctx.lineWidth = 1.4;
  for (let r = 0; r < world.fogRows; r++) {
    for (let c = 0; c < world.fogCols; c++) {
      if (world.terrain[r * world.fogCols + c] !== 2) continue;
      if ((r + c) % 2 !== 0) continue;
      const p = worldToIso((c + 0.5) * cellW, (r + 0.5) * cellH);
      ctx.beginPath();
      ctx.moveTo(p.ix - 9, p.iy);
      ctx.quadraticCurveTo(p.ix, p.iy - 3, p.ix + 9, p.iy);
      ctx.stroke();
    }
  }

  // 4. Micro Surface Detail: Grass Blades, Wildflowers & Pebbles (looks awesome zoomed in!)
  for (let i = 0; i < 650; i++) {
    const wx = rng.range(15, world.width - 15);
    const wy = rng.range(15, world.height - 15);
    const col = Math.floor((wx / world.width) * world.fogCols);
    const row = Math.floor((wy / world.height) * world.fogRows);
    if (world.terrain[row * world.fogCols + col] === 2) continue;
    const p = worldToIso(wx, wy);
    const roll = rng.next();
    if (roll < 0.72) {
      // Grass tuft
      ctx.strokeStyle = roll < 0.36 ? 'rgba(130, 168, 68, 0.45)' : 'rgba(42, 68, 28, 0.42)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(p.ix, p.iy);
      ctx.lineTo(p.ix - 2, p.iy - 4);
      ctx.moveTo(p.ix, p.iy);
      ctx.lineTo(p.ix + 2, p.iy - 3.5);
      ctx.stroke();
    } else if (roll < 0.88) {
      // Tiny meadow wildflower
      ctx.fillStyle = roll < 0.8 ? 'rgba(250, 232, 130, 0.65)' : 'rgba(241, 245, 249, 0.55)';
      ctx.beginPath();
      ctx.arc(p.ix, p.iy, 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Small pebble
      ctx.fillStyle = 'rgba(100, 116, 139, 0.48)';
      ctx.beginPath();
      ctx.ellipse(p.ix, p.iy, 2.4, 1.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Subtle isometric tile mesh lines (very faint, authentic AoE II map texture)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.032)';
  ctx.lineWidth = 1;
  const gridStep = world.width / 16;
  for (let g = gridStep; g < world.width; g += gridStep) {
    const a = worldToIso(g, 0);
    const b = worldToIso(g, world.height);
    ctx.beginPath();
    ctx.moveTo(a.ix, a.iy);
    ctx.lineTo(b.ix, b.iy);
    ctx.stroke();

    const c = worldToIso(0, g);
    const d = worldToIso(world.width, g);
    ctx.beginPath();
    ctx.moveTo(c.ix, c.iy);
    ctx.lineTo(d.ix, d.iy);
    ctx.stroke();
  }

  ctx.restore(); // End clip

  // Ornate gilded diamond map border
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.58)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(top.ix, top.iy);
  ctx.lineTo(right.ix, right.iy);
  ctx.lineTo(bottom.ix, bottom.iy);
  ctx.lineTo(left.ix, left.iy);
  ctx.closePath();
  ctx.stroke();

  ctx.restore();

  return {
    seedNumber: world.seedNumber,
    canvas,
    originX,
    originY,
    scale,
  };
}
