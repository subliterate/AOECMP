import { AGE_ROMAN, UNIT_DEFS } from '../engine/constants';
import {
  BuildingEntity,
  PlayerState,
  RelicEntity,
  ResourceNode,
  UnitEntity,
} from '../engine/types';

// Color helper to darken/lighten hex strings smoothly for 2.5D lighting
function shadeHex(hex: string, pct: number): string {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  const r = Math.min(255, Math.max(0, ((num >> 16) & 255) + pct));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 255) + pct));
  const b = Math.min(255, Math.max(0, (num & 255) + pct));
  return `rgb(${r},${g},${b})`;
}

// Draw a 2.5D isometric extruded box anchored at bottom-center (cx, cy)
function drawIsoBox(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  hw: number, // half-width in iso screen X
  hd: number, // half-depth in iso screen Y
  h: number, // extrusion height upward
  topColor: string,
  leftColor: string,
  rightColor: string,
  strokeColor?: string
): void {
  // Top face
  ctx.fillStyle = topColor;
  ctx.beginPath();
  ctx.moveTo(cx, cy - h - hd);
  ctx.lineTo(cx + hw, cy - h);
  ctx.lineTo(cx, cy - h + hd);
  ctx.lineTo(cx - hw, cy - h);
  ctx.closePath();
  ctx.fill();
  if (strokeColor) {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  // Left (sunlit) wall
  ctx.fillStyle = leftColor;
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy - h);
  ctx.lineTo(cx, cy - h + hd);
  ctx.lineTo(cx, cy + hd);
  ctx.lineTo(cx - hw, cy);
  ctx.closePath();
  ctx.fill();

  // Right (shaded) wall
  ctx.fillStyle = rightColor;
  ctx.beginPath();
  ctx.moveTo(cx, cy - h + hd);
  ctx.lineTo(cx + hw, cy - h);
  ctx.lineTo(cx + hw, cy);
  ctx.lineTo(cx, cy + hd);
  ctx.closePath();
  ctx.fill();

  if (strokeColor) {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 0.7;
    ctx.stroke();
  }
}

// Draw a pitched isometric medieval roof on top of a box at elevation baseH
function drawIsoPitchedRoof(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  hw: number,
  hd: number,
  baseH: number,
  ridgeH: number,
  litColor: string,
  shadedColor: string
): void {
  const apexY = cy - baseH - ridgeH;
  // Front-left roof slope
  ctx.fillStyle = litColor;
  ctx.beginPath();
  ctx.moveTo(cx - hw * 1.08, cy - baseH + 1);
  ctx.lineTo(cx, cy - baseH + hd * 1.08);
  ctx.lineTo(cx + hw * 0.25, apexY + hd * 0.2);
  ctx.lineTo(cx - hw * 0.25, apexY - hd * 0.2);
  ctx.closePath();
  ctx.fill();

  // Front-right roof slope
  ctx.fillStyle = shadedColor;
  ctx.beginPath();
  ctx.moveTo(cx, cy - baseH + hd * 1.08);
  ctx.lineTo(cx + hw * 1.08, cy - baseH + 1);
  ctx.lineTo(cx + hw * 0.25, apexY + hd * 0.2);
  ctx.closePath();
  ctx.fill();

  // Back-left slope
  ctx.fillStyle = shadeHex(litColor, 18);
  ctx.beginPath();
  ctx.moveTo(cx - hw * 1.08, cy - baseH + 1);
  ctx.lineTo(cx, cy - baseH - hd * 1.08);
  ctx.lineTo(cx - hw * 0.25, apexY - hd * 0.2);
  ctx.closePath();
  ctx.fill();

  // Back-right slope
  ctx.fillStyle = shadedColor;
  ctx.beginPath();
  ctx.moveTo(cx, cy - baseH - hd * 1.08);
  ctx.lineTo(cx + hw * 1.08, cy - baseH + 1);
  ctx.lineTo(cx + hw * 0.25, apexY + hd * 0.2);
  ctx.lineTo(cx - hw * 0.25, apexY - hd * 0.2);
  ctx.closePath();
  ctx.fill();

  // Timber roof ridge highlight
  ctx.strokeStyle = 'rgba(254, 240, 198, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cx - hw * 0.25, apexY - hd * 0.2);
  ctx.lineTo(cx + hw * 0.25, apexY + hd * 0.2);
  ctx.stroke();
}

function drawFlutterFlag(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  poleH: number,
  color: string,
  nowSec: number,
  phase: number
): void {
  const wave = Math.sin(nowSec * 6.5 + phase) * 2.5;
  ctx.strokeStyle = '#d6c3a5';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - poleH);
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - poleH);
  ctx.quadraticCurveTo(x + 6, y - poleH + 2 + wave, x + 12, y - poleH + 3 - wave * 0.5);
  ctx.lineTo(x + 9, y - poleH + 6.5);
  ctx.lineTo(x, y - poleH + 7);
  ctx.closePath();
  ctx.fill();
}

// ======================= NATURAL RESOURCES & RELICS =======================

export function drawIsoResource(
  ctx: CanvasRenderingContext2D,
  node: ResourceNode,
  ix: number,
  iy: number,
  nowSec: number
): void {
  const ratio = Math.max(0.38, node.amount / Math.max(1, node.maxAmount));

  if (node.type === 'wood') {
    const sway = Math.sin(nowSec * 1.6 + node.id * 0.7) * 1.1;
    const scale = 0.65 + ratio * 0.55;
    const h = 24 * scale;

    // Ground shadow
    ctx.fillStyle = 'rgba(12, 22, 10, 0.36)';
    ctx.beginPath();
    ctx.ellipse(ix + 6, iy + 2, 12 * scale, 6.5 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Bark trunk
    ctx.fillStyle = '#5a3a22';
    ctx.fillRect(ix - 2.2 * scale, iy - h * 0.55, 4.4 * scale, h * 0.58);

    // Multi-layered lush AoE II oak/pine foliage crown
    const isPine = node.id % 3 === 0;
    if (isPine) {
      for (let tier = 0; tier < 3; tier++) {
        const ty = iy - h * (0.45 + tier * 0.28);
        const tw = (12.5 - tier * 2.8) * scale;
        ctx.fillStyle = tier === 0 ? '#1b4724' : tier === 1 ? '#265c2f' : '#35783d';
        ctx.beginPath();
        ctx.moveTo(ix + sway * (tier * 0.4), ty - 11 * scale);
        ctx.lineTo(ix + tw + sway * 0.3, ty + 2);
        ctx.lineTo(ix - tw + sway * 0.3, ty + 2);
        ctx.closePath();
        ctx.fill();
      }
    } else {
      const cy = iy - h * 0.8;
      ctx.fillStyle = '#1d4d25';
      ctx.beginPath();
      ctx.arc(ix + 3 * scale + sway, cy + 2 * scale, 10.5 * scale, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#2a6932';
      ctx.beginPath();
      ctx.arc(ix - 2 * scale + sway, cy, 10.5 * scale, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#438c43';
      ctx.beginPath();
      ctx.arc(ix - 3.5 * scale + sway, cy - 3.5 * scale, 6.2 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  if (node.type === 'gold') {
    const s = 0.72 + ratio * 0.42;
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.beginPath();
    ctx.ellipse(ix + 3, iy + 3, 14 * s, 7.5 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Jagged bronze/gold rocky outcrop
    ctx.fillStyle = '#8a5a18';
    ctx.beginPath();
    ctx.moveTo(ix - 13 * s, iy + 2);
    ctx.lineTo(ix - 7 * s, iy - 10 * s);
    ctx.lineTo(ix + 2 * s, iy - 13 * s);
    ctx.lineTo(ix + 12 * s, iy - 4 * s);
    ctx.lineTo(ix + 11 * s, iy + 4 * s);
    ctx.lineTo(ix - 3 * s, iy + 6 * s);
    ctx.closePath();
    ctx.fill();

    // Sunlit gleaming gold veins
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.moveTo(ix - 7 * s, iy - 2 * s);
    ctx.lineTo(ix - 2 * s, iy - 10 * s);
    ctx.lineTo(ix + 5 * s, iy - 6 * s);
    ctx.lineTo(ix + 1 * s, iy + 1 * s);
    ctx.closePath();
    ctx.fill();

    // Animated gold sparkle
    const spark = Math.sin(nowSec * 4.5 + node.id * 1.9);
    if (spark > 0.55) {
      ctx.fillStyle = '#fef9c3';
      ctx.beginPath();
      ctx.arc(ix - 1 * s, iy - 7 * s, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  if (node.type === 'stone') {
    const s = 0.72 + ratio * 0.42;
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse(ix + 2, iy + 3, 13 * s, 7 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#64748b';
    ctx.beginPath();
    ctx.moveTo(ix - 12 * s, iy + 2);
    ctx.lineTo(ix - 6 * s, iy - 9 * s);
    ctx.lineTo(ix + 5 * s, iy - 10 * s);
    ctx.lineTo(ix + 12 * s, iy + 1);
    ctx.lineTo(ix + 2 * s, iy + 5 * s);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(ix - 8 * s, iy - 1 * s);
    ctx.lineTo(ix - 4 * s, iy - 8 * s);
    ctx.lineTo(ix + 4 * s, iy - 7 * s);
    ctx.lineTo(ix + 2 * s, iy);
    ctx.closePath();
    ctx.fill();
    return;
  }

  // Berry bush (food)
  const s = 0.72 + ratio * 0.38;
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(ix + 2, iy + 2, 11 * s, 6 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#255c27';
  ctx.beginPath();
  ctx.arc(ix - 4 * s, iy - 2 * s, 6.5 * s, 0, Math.PI * 2);
  ctx.arc(ix + 4 * s, iy - 1.5 * s, 6 * s, 0, Math.PI * 2);
  ctx.arc(ix, iy - 5 * s, 6.5 * s, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f43f5e';
  const berries = [
    [-4, -3],
    [2, -5],
    [5, -1],
    [-1, -1],
    [-5, -6],
  ];
  for (const [bx, by] of berries) {
    ctx.beginPath();
    ctx.arc(ix + bx * s, iy + by * s, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function drawIsoRelic(
  ctx: CanvasRenderingContext2D,
  relic: RelicEntity,
  ix: number,
  iy: number,
  nowSec: number
): void {
  if (relic.garrisonBuildingId !== null) return;
  const pulse = 0.5 + 0.5 * Math.sin(nowSec * 3.8 + relic.id);

  // Heavenly golden light shaft
  const rayGrad = ctx.createLinearGradient(ix, iy - 46, ix, iy + 4);
  rayGrad.addColorStop(0, 'rgba(254, 240, 138, 0)');
  rayGrad.addColorStop(0.65, `rgba(250, 204, 21, ${0.22 + pulse * 0.2})`);
  rayGrad.addColorStop(1, 'rgba(254, 240, 138, 0.5)');
  ctx.fillStyle = rayGrad;
  ctx.beginPath();
  ctx.moveTo(ix - 10, iy - 46);
  ctx.lineTo(ix + 10, iy - 46);
  ctx.lineTo(ix + 5, iy + 4);
  ctx.lineTo(ix - 5, iy + 4);
  ctx.closePath();
  ctx.fill();

  // Golden reliquary casket on stone plinth
  drawIsoBox(ctx, ix, iy + 2, 7, 3.8, 4, '#cbd5e1', '#94a3b8', '#64748b');
  drawIsoBox(ctx, ix, iy - 2, 5.5, 3, 7, '#fef08a', '#facc15', '#ca8a04', '#854d0e');
}

// ======================= 2.5D MEDIEVAL BUILDINGS =======================

export function drawIsoBuilding(
  ctx: CanvasRenderingContext2D,
  b: BuildingEntity,
  owner: PlayerState,
  ix: number,
  iy: number,
  nowSec: number,
  isSelected: boolean,
  showAllHp: boolean
): void {
  const teamCol = owner.config.teamColor;
  const teamLit = shadeHex(teamCol, 28);
  const teamDark = shadeHex(teamCol, -36);

  // Soft isometric foundation shadow
  ctx.fillStyle = 'rgba(10, 15, 10, 0.38)';
  ctx.beginPath();
  ctx.ellipse(ix + 5, iy + 5, b.radius * 1.15, b.radius * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();

  if (isSelected) {
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(ix, iy + 2, b.radius * 1.28, b.radius * 0.68, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.save();
  if (!b.complete) {
    ctx.globalAlpha = 0.78;
  }

  // Tilled golden AoE II wheat farms next to completed Mills & Town Centers
  if (b.complete && (b.type === 'mill' || b.type === 'town_center')) {
    const farmOffsets =
      b.type === 'mill'
        ? [
            [-28, 16],
            [28, 16],
          ]
        : [[-48, 18]];
    for (const [fx, fy] of farmOffsets) {
      ctx.fillStyle = '#8a6b32';
      ctx.beginPath();
      ctx.moveTo(ix + fx, iy + fy - 11);
      ctx.lineTo(ix + fx + 20, iy + fy);
      ctx.lineTo(ix + fx, iy + fy + 11);
      ctx.lineTo(ix + fx - 20, iy + fy);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 1;
      for (let furrow = -10; furrow <= 10; furrow += 5) {
        ctx.beginPath();
        ctx.moveTo(ix + fx + furrow - 6, iy + fy + furrow * 0.45 - 3);
        ctx.lineTo(ix + fx + furrow + 6, iy + fy + furrow * 0.45 + 3);
        ctx.stroke();
      }
    }
  }

  const buildScale = b.complete ? 1 : 0.35 + b.buildProgress * 0.65;

  if (b.type === 'town_center') {
    // Cobbled courtyard base
    drawIsoBox(ctx, ix, iy + 4, 38, 20, 4, '#a89f8d', '#7c7464', '#5c5548');
    // Left timber-and-stone hall
    drawIsoBox(ctx, ix - 14, iy - 4, 15, 9, 18 * buildScale, '#d6cbb8', '#c8bba4', '#9e907a', '#574c3d');
    drawIsoPitchedRoof(ctx, ix - 14, iy - 4, 15, 9, 18 * buildScale, 12 * buildScale, teamLit, teamDark);
    // Right grand hall
    drawIsoBox(ctx, ix + 14, iy - 2, 16, 10, 21 * buildScale, '#d6cbb8', '#cbbda5', '#9c8f79', '#574c3d');
    drawIsoPitchedRoof(ctx, ix + 14, iy - 2, 16, 10, 21 * buildScale, 14 * buildScale, teamLit, teamDark);
    // Central bell arch & Age Roman badge
    drawIsoBox(ctx, ix, iy + 9, 9, 5, 11 * buildScale, '#948671', '#b5a68e', '#7e715e');
    if (b.complete) {
      drawFlutterFlag(ctx, ix + 14, iy - 35, 16, teamCol, nowSec, b.id);
      ctx.fillStyle = '#fef08a';
      ctx.font = 'bold 10px Cinzel, serif';
      ctx.textAlign = 'center';
      ctx.fillText(AGE_ROMAN[owner.age], ix, iy + 6);
    }
  } else if (b.type === 'castle') {
    // Massive 4-turret crenellated medieval stone fortress!
    const h = 34 * buildScale;
    drawIsoBox(ctx, ix, iy + 5, 34, 18, h, '#94a3b8', '#cbd5e1', '#64748b', '#334155');
    // Portcullis arched gate
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(ix - 11, iy + 7, 6, Math.PI, 0);
    ctx.lineTo(ix - 5, iy + 14);
    ctx.lineTo(ix - 17, iy + 14);
    ctx.closePath();
    ctx.fill();
    // 4 Corner Turrets
    const turrets = [
      [-26, -1],
      [26, -1],
      [0, -14],
      [0, 12],
    ];
    for (let ti = 0; ti < turrets.length; ti++) {
      const [tx, ty] = turrets[ti];
      drawIsoBox(ctx, ix + tx, iy + ty, 8, 4.5, (h + 10), '#cbd5e1', '#e2e8f0', '#64748b', '#334155');
      // Team-colored turret roof cap
      drawIsoPitchedRoof(ctx, ix + tx, iy + ty, 8.5, 5, h + 10, 9 * buildScale, teamLit, teamDark);
    }
    // Central Keep Spire
    drawIsoBox(ctx, ix, iy - 4, 14, 8, h + 14, '#e2e8f0', '#cbd5e1', '#64748b');
    drawIsoPitchedRoof(ctx, ix, iy - 4, 15, 8.5, h + 14, 15 * buildScale, teamLit, teamDark);
    if (b.complete) {
      drawFlutterFlag(ctx, ix, iy - h - 29, 18, teamCol, nowSec, b.id);
      drawFlutterFlag(ctx, ix - 26, iy - h - 18, 12, teamCol, nowSec, b.id + 1);
      drawFlutterFlag(ctx, ix + 26, iy - h - 18, 12, teamCol, nowSec, b.id + 2);
    }
  } else if (b.type === 'wonder') {
    // Colossal Golden Imperial Wonder Cathedral / Monument!
    const pulse = 0.5 + 0.5 * Math.sin(nowSec * 3.2);
    if (b.complete) {
      const aura = ctx.createRadialGradient(ix, iy - 22, 8, ix, iy - 22, 84 + pulse * 14);
      aura.addColorStop(0, 'rgba(250, 204, 21, 0.42)');
      aura.addColorStop(1, 'rgba(250, 204, 21, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(ix, iy - 22, 84 + pulse * 14, 0, Math.PI * 2);
      ctx.fill();
    }
    drawIsoBox(ctx, ix, iy + 8, 44, 23, 14 * buildScale, '#f5e6c8', '#e5cfa3', '#b89f72', '#854d0e');
    drawIsoBox(ctx, ix, iy + 2, 31, 16, 28 * buildScale, '#fef08a', '#facc15', '#ca8a04', '#854d0e');
    drawIsoBox(ctx, ix, iy - 4, 18, 9.5, 42 * buildScale, '#fffbeb', '#fde047', '#b45309', '#78350f');
    // Golden Dome Spire
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(ix, iy - 4 - 42 * buildScale, 12 * buildScale, Math.PI, 0);
    ctx.fill();
    ctx.strokeStyle = teamCol;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    if (b.complete) {
      drawFlutterFlag(ctx, ix, iy - 58, 22, teamCol, nowSec, b.id);
    }
  } else if (b.type === 'watch_tower') {
    const h = 36 * buildScale;
    drawIsoBox(ctx, ix, iy + 3, 12, 6.5, h, '#cbd5e1', '#d8dee9', '#64748b', '#334155');
    drawIsoBox(ctx, ix, iy + 3 - h, 14, 7.5, 5, '#e2e8f0', teamLit, teamDark);
    // Arrow slit
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(ix - 6, iy - h * 0.55, 2, 7);
    ctx.fillRect(ix + 4, iy - h * 0.55, 2, 7);
    if (b.complete) {
      drawFlutterFlag(ctx, ix, iy - h - 5, 13, teamCol, nowSec, b.id);
    }
  } else if (b.type === 'monastery') {
    const h = 22 * buildScale;
    drawIsoBox(ctx, ix, iy + 4, 24, 13, h, '#f1f5f9', '#e2e8f0', '#94a3b8', '#475569');
    drawIsoPitchedRoof(ctx, ix, iy + 4, 24, 13, h, 14 * buildScale, teamLit, teamDark);
    // Golden Cathedral Cross Spire
    const cyTop = iy + 4 - h - 14 * buildScale;
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(ix, cyTop + 2);
    ctx.lineTo(ix, cyTop - 13);
    ctx.moveTo(ix - 5, cyTop - 8);
    ctx.lineTo(ix + 5, cyTop - 8);
    ctx.stroke();
    // Stained-glass rose window
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(ix - 10, iy - 5, 4, 0, Math.PI * 2);
    ctx.fill();
    if (b.garrisonedRelics.length > 0) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(ix, iy + 4, 30, 16, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (b.type === 'mill') {
    const h = 24 * buildScale;
    drawIsoBox(ctx, ix, iy + 3, 13, 7, h, '#d6c5a9', '#cbb796', '#8f7d63', '#574c3d');
    drawIsoPitchedRoof(ctx, ix, iy + 3, 13.5, 7.5, h, 9 * buildScale, teamLit, teamDark);
    // Spinning Windmill Sails!!
    if (b.complete) {
      const hubX = ix - 7;
      const hubY = iy - h + 6;
      const rot = nowSec * 1.45 + b.id;
      ctx.save();
      ctx.translate(hubX, hubY);
      ctx.rotate(rot);
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 2;
      for (let blade = 0; blade < 4; blade++) {
        ctx.rotate(Math.PI * 0.5);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -17);
        ctx.stroke();
        ctx.fillStyle = 'rgba(254, 249, 195, 0.78)';
        ctx.fillRect(1, -16, 4.5, 11);
      }
      ctx.restore();
    }
  } else if (b.type === 'blacksmith') {
    const h = 16 * buildScale;
    drawIsoBox(ctx, ix, iy + 3, 21, 11, h, '#94a3b8', '#a8a29e', '#57534e', '#292524');
    drawIsoPitchedRoof(ctx, ix, iy + 3, 21, 11, h, 10 * buildScale, teamLit, teamDark);
    // Glowing forge fire
    const glow = 0.7 + 0.3 * Math.sin(nowSec * 9 + b.id);
    ctx.fillStyle = `rgba(249, 115, 22, ${glow})`;
    ctx.beginPath();
    ctx.arc(ix + 10, iy + 2, 5, 0, Math.PI * 2);
    ctx.fill();
    // Rising forge smoke
    if (b.complete) {
      const sm = (nowSec * 14 + b.id * 7) % 18;
      ctx.fillStyle = `rgba(203, 213, 225, ${0.42 * (1 - sm / 18)})`;
      ctx.beginPath();
      ctx.arc(ix + 7, iy - h - 10 - sm, 3.5 + sm * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (b.type === 'archery_range') {
    const h = 16 * buildScale;
    drawIsoBox(ctx, ix, iy + 3, 23, 12, h, '#c2a67d', '#b89a6e', '#7d6647', '#4a3a26');
    drawIsoPitchedRoof(ctx, ix, iy + 3, 23, 12, h, 10 * buildScale, teamLit, teamDark);
    // Iconic AoE II Bullseye Targets out front!
    if (b.complete) {
      for (const ox of [-14, -4]) {
        const tx = ix + ox;
        const ty = iy + 14;
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(tx, ty, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(tx, ty, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (b.type === 'barracks' || b.type === 'stable' || b.type === 'siege_workshop') {
    const h = (b.type === 'siege_workshop' ? 20 : 18) * buildScale;
    const hw = b.type === 'siege_workshop' ? 26 : 24;
    const hd = b.type === 'siege_workshop' ? 14 : 13;
    drawIsoBox(ctx, ix, iy + 4, hw, hd, h, '#b8a894', '#b5a38d', '#7a6c5a', '#443a2e');
    drawIsoPitchedRoof(ctx, ix, iy + 4, hw, hd, h, 11 * buildScale, teamLit, teamDark);
    // Arched timber gate
    ctx.fillStyle = '#291d12';
    ctx.fillRect(ix - 11, iy - 1, 7, 10);
    if (b.complete) {
      drawFlutterFlag(ctx, ix + hw * 0.45, iy - h - 6, 12, teamCol, nowSec, b.id);
    }
  } else if (b.type === 'house') {
    const h = 12 * buildScale;
    drawIsoBox(ctx, ix, iy + 2, 14, 7.5, h, '#e2d5be', '#d6c5a9', '#9c8c74', '#5c4e3c');
    drawIsoPitchedRoof(ctx, ix, iy + 2, 14.5, 8, h, 9 * buildScale, teamLit, teamDark);
  } else {
    // Lumber Camp / Mining Camp
    const h = 11 * buildScale;
    drawIsoBox(ctx, ix, iy + 2, 16, 8.5, h, '#9a7b52', '#8a6b44', '#5e472c', '#3d2c19');
    drawIsoPitchedRoof(ctx, ix, iy + 2, 16, 8.5, h, 7 * buildScale, teamLit, teamDark);
    if (b.type === 'lumber_camp') {
      // Stacked timber logs
      ctx.fillStyle = '#6b4423';
      ctx.fillRect(ix - 14, iy + 6, 11, 3.5);
      ctx.fillRect(ix - 13, iy + 3, 9, 3);
    } else {
      // Gleaming ore pile
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(ix + 10, iy + 7, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Timber construction scaffolding when incomplete
  if (!b.complete) {
    ctx.strokeStyle = '#d4a359';
    ctx.lineWidth = 1.6;
    const sw = b.radius * 0.9;
    ctx.beginPath();
    ctx.moveTo(ix - sw, iy + 6);
    ctx.lineTo(ix - sw, iy - 18);
    ctx.moveTo(ix + sw, iy + 6);
    ctx.lineTo(ix + sw, iy - 18);
    ctx.moveTo(ix - sw, iy - 6);
    ctx.lineTo(ix + sw, iy - 6);
    ctx.stroke();
  }

  ctx.restore();

  // Animated Fire & Smoke Plumes when damaged (<60% HP)
  if (b.complete && b.hp < b.maxHp * 0.6) {
    const severity = 1 - b.hp / (b.maxHp * 0.6);
    const flames = severity > 0.5 ? 3 : 2;
    for (let f = 0; f < flames; f++) {
      const fx = ix + (f - 1) * 11;
      const fy = iy - 10 - (f % 2) * 6;
      const flick = Math.sin(nowSec * 14 + b.id + f * 2) * 3;
      // Rising smoke
      const sm = (nowSec * 18 + f * 9 + b.id) % 24;
      ctx.fillStyle = `rgba(30, 41, 59, ${0.48 * (1 - sm / 24)})`;
      ctx.beginPath();
      ctx.arc(fx + flick * 0.4, fy - 10 - sm, 4.5 + sm * 0.25, 0, Math.PI * 2);
      ctx.fill();
      // Flame tongue
      ctx.fillStyle = 'rgba(249, 115, 22, 0.88)';
      ctx.beginPath();
      ctx.ellipse(fx, fy, 4.5, 7 + flick * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(254, 240, 138, 0.92)';
      ctx.beginPath();
      ctx.ellipse(fx, fy + 1, 2.2, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Construction or Health Bar
  if (!b.complete) {
    const bw = 42;
    ctx.fillStyle = 'rgba(0,0,0,0.8)';
    ctx.fillRect(ix - bw * 0.5, iy + 14, bw, 5);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(ix - bw * 0.5 + 1, iy + 15, (bw - 2) * b.buildProgress, 3);
  } else if (showAllHp || b.hp < b.maxHp) {
    const bw = Math.max(34, b.radius * 1.45);
    const pct = Math.max(0, b.hp / b.maxHp);
    const barY = iy - (b.type === 'castle' || b.type === 'wonder' ? 62 : 36);
    ctx.fillStyle = 'rgba(0,0,0,0.82)';
    ctx.fillRect(ix - bw * 0.5, barY, bw, 5);
    ctx.fillStyle = pct > 0.55 ? '#22c55e' : pct > 0.25 ? '#eab308' : '#ef4444';
    ctx.fillRect(ix - bw * 0.5 + 1, barY + 1, (bw - 2) * pct, 3);
  }
}

// ======================= ANIMATED 2.5D UNITS =======================

export function drawIsoUnit(
  ctx: CanvasRenderingContext2D,
  u: UnitEntity,
  owner: PlayerState,
  ix: number,
  iy: number,
  nowSec: number,
  isSelected: boolean,
  showAllHp: boolean
): void {
  const teamCol = owner.config.teamColor;
  const teamLight = owner.config.teamColorLight;
  const cls = UNIT_DEFS[u.type].unitClass;
  const moving = Math.hypot(u.vx, u.vy) > 4;
  const bob = moving ? Math.abs(Math.sin(nowSec * 11 + u.id)) * 2.2 : 0;
  const facing = u.vx < -2 ? -1 : 1;
  const swing = u.state === 'attacking' ? Math.sin(nowSec * 12 + u.id) : 0;

  if (isSelected) {
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(ix, iy + 1, 12, 6.5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Voted Feature: Heroic Warlord Golden Aura & Crown Glint!
  if (u.veteran) {
    const vPulse = 0.5 + 0.5 * Math.sin(nowSec * 5 + u.id);
    ctx.strokeStyle = `rgba(250, 204, 21, ${0.55 + vPulse * 0.4})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(ix, iy + 1.5, 11.5, 6, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Soft elliptical ground shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
  ctx.beginPath();
  ctx.ellipse(ix + 1.5, iy + 2, cls === 'siege' ? 14 : cls === 'cavalry' ? 11 : 6.5, cls === 'siege' ? 7 : 3.8, 0, 0, Math.PI * 2);
  ctx.fill();

  const y = iy - bob;

  if (cls === 'siege') {
    if (u.type === 'trebuchet') {
      // Iconic Tall Timber A-Frame Trebuchet!
      ctx.strokeStyle = '#713f12';
      ctx.lineWidth = 2.6;
      // Base skids
      ctx.beginPath();
      ctx.moveTo(ix - 13, y + 3);
      ctx.lineTo(ix + 13, y + 3);
      // A-frame struts
      ctx.moveTo(ix - 10, y + 3);
      ctx.lineTo(ix, y - 22);
      ctx.lineTo(ix + 10, y + 3);
      ctx.stroke();
      // Swinging throwing spar
      const armAngle = -0.65 + (u.state === 'attacking' ? Math.sin(nowSec * 4.5 + u.id) * 0.75 : 0);
      ctx.strokeStyle = '#a16207';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(ix - Math.cos(armAngle) * 10 * facing, y - 18 - Math.sin(armAngle) * 10);
      ctx.lineTo(ix + Math.cos(armAngle) * 17 * facing, y - 18 + Math.sin(armAngle) * 17);
      ctx.stroke();
      // Team cloth banner + counterweight
      ctx.fillStyle = teamCol;
      ctx.fillRect(ix - 5, y - 9, 10, 7);
    } else if (u.type === 'mangonel') {
      // Wheeled Timber Mangonel Catapult
      drawIsoBox(ctx, ix, y + 1, 11, 6, 7, '#92400e', '#78350f', '#451a03');
      // Wheels
      ctx.fillStyle = '#451a03';
      ctx.beginPath();
      ctx.arc(ix - 7, y + 3, 3.5, 0, Math.PI * 2);
      ctx.arc(ix + 7, y + 3, 3.5, 0, Math.PI * 2);
      ctx.fill();
      // Throwing arm + stone cup
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(ix, y - 4);
      ctx.lineTo(ix - 9 * facing, y - 15 + swing * 4);
      ctx.stroke();
      ctx.fillStyle = teamCol;
      ctx.fillRect(ix - 4, y - 7, 8, 4);
    } else {
      // Covered Iron-Shod Battering Ram
      drawIsoBox(ctx, ix, y + 1, 12, 6.5, 8, teamCol, '#78350f', '#451a03');
      drawIsoPitchedRoof(ctx, ix, y + 1, 12, 6.5, 8, 5, teamCol, shadeHex(teamCol, -35));
      // Swinging iron ram head
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(ix + 9 * facing + swing * 3, y - 3, 6 * facing, 3.5);
    }
  } else if (cls === 'cavalry') {
    // Detailed Horse + Armored Rider!
    const horseCoat = u.type === 'knight' ? '#e2e8f0' : '#78350f';
    // Animated legs
    const legSwing = moving ? Math.sin(nowSec * 14 + u.id) * 3 : 0;
    ctx.strokeStyle = '#451a03';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(ix - 5, y - 2);
    ctx.lineTo(ix - 6 + legSwing, y + 3);
    ctx.moveTo(ix + 5, y - 2);
    ctx.lineTo(ix + 6 - legSwing, y + 3);
    ctx.stroke();

    // Horse body
    ctx.fillStyle = horseCoat;
    ctx.beginPath();
    ctx.ellipse(ix, y - 5, 9, 4.8, 0, 0, Math.PI * 2);
    ctx.fill();
    // Horse neck & head
    ctx.beginPath();
    ctx.ellipse(ix + 7 * facing, y - 10, 3.5, 4.5, facing * 0.4, 0, Math.PI * 2);
    ctx.fill();
    // Team barding cloth on Heavy Knights
    ctx.fillStyle = teamCol;
    ctx.fillRect(ix - 5, y - 8, 10, 5);
    // Rider torso & plumed helm
    ctx.fillStyle = u.type === 'knight' ? '#cbd5e1' : teamCol;
    ctx.fillRect(ix - 3, y - 15, 6, 7);
    ctx.fillStyle = u.type === 'knight' ? '#f8fafc' : '#fde68a';
    ctx.beginPath();
    ctx.arc(ix, y - 17, 3, 0, Math.PI * 2);
    ctx.fill();
    // Knight lance or sword
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ix + 2 * facing, y - 12);
    ctx.lineTo(ix + 14 * facing, y - 18 + swing * 5);
    ctx.stroke();
  } else if (u.type === 'villager') {
    // Medieval Villager with Tunic, Straw Hat, Tool & Carried Resource Bundle
    ctx.fillStyle = teamCol;
    ctx.fillRect(ix - 3, y - 10, 6, 8);
    // Head + straw hat
    ctx.fillStyle = '#f5d0a9';
    ctx.beginPath();
    ctx.arc(ix, y - 13, 2.7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#eab308';
    ctx.beginPath();
    ctx.ellipse(ix, y - 15, 4.5, 1.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Carrying resource bundle visibly!
    if (u.carryAmount > 1 && u.carryType) {
      const cMap = { food: '#f43f5e', wood: '#78350f', gold: '#facc15', stone: '#cbd5e1' };
      ctx.fillStyle = cMap[u.carryType];
      ctx.beginPath();
      ctx.arc(ix + 4.5 * facing, y - 8, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (u.state === 'gathering' || u.state === 'building') {
      // Swinging axe / hammer
      const chop = Math.sin(nowSec * 12 + u.id) * 5;
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(ix + 2 * facing, y - 8);
      ctx.lineTo(ix + 8 * facing, y - 12 + chop);
      ctx.stroke();
    }
  } else if (u.type === 'monk') {
    // Flowing golden-trimmed monastic robe + staff
    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.moveTo(ix - 4.5, y + 1);
    ctx.lineTo(ix - 3, y - 12);
    ctx.lineTo(ix + 3, y - 12);
    ctx.lineTo(ix + 4.5, y + 1);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = teamCol;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(ix, y - 14.5, 2.8, 0, Math.PI * 2);
    ctx.fill();
    // Wooden staff
    ctx.strokeStyle = '#a16207';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ix + 5 * facing, y + 1);
    ctx.lineTo(ix + 5 * facing, y - 17);
    ctx.stroke();
    if (u.carryingRelicId !== null) {
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ix, y - 10, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (cls === 'archer') {
    // Hooded Ranger / Crossbowman / Skirmisher
    ctx.fillStyle = teamCol;
    ctx.fillRect(ix - 3.2, y - 11, 6.4, 9);
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.arc(ix, y - 13.5, 2.8, 0, Math.PI * 2);
    ctx.fill();
    if (u.type === 'skirmisher') {
      // Round buckler shield + javelin
      ctx.fillStyle = teamLight;
      ctx.beginPath();
      ctx.arc(ix - 4 * facing, y - 7, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#d4a359';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(ix + 2 * facing, y - 12);
      ctx.lineTo(ix + 10 * facing, y - 17);
      ctx.stroke();
    } else {
      // Drawn wooden bow arc
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(ix + 4 * facing, y - 9, 5, facing > 0 ? -1.1 : Math.PI - 1.1, facing > 0 ? 1.1 : Math.PI + 1.1);
      ctx.stroke();
    }
  } else {
    // Infantry: Man-at-Arms & Pikeman
    ctx.fillStyle = teamCol;
    ctx.fillRect(ix - 3.5, y - 11.5, 7, 9.5);
    // Steel helm
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(ix, y - 14, 3.1, 0, Math.PI * 2);
    ctx.fill();
    if (u.type === 'pikeman') {
      // Tall gleaming Halberd/Pike
      ctx.strokeStyle = '#a16207';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ix + 3 * facing, y);
      ctx.lineTo(ix + 8 * facing, y - 24 + swing * 4);
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(ix + 8 * facing, y - 27 + swing * 4);
      ctx.lineTo(ix + 11 * facing, y - 21 + swing * 4);
      ctx.lineTo(ix + 6 * facing, y - 21 + swing * 4);
      ctx.closePath();
      ctx.fill();
    } else {
      // Heater shield + swinging broadsword
      ctx.fillStyle = teamLight;
      ctx.fillRect(ix - 6 * facing, y - 10, 4, 6);
      ctx.strokeStyle = '#f1f5f9';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(ix + 3 * facing, y - 9);
      ctx.lineTo(ix + 10 * facing, y - 15 + swing * 7);
      ctx.stroke();
    }
  }

  // Veteran golden crown star overhead
  if (u.veteran) {
    const crownY = cls === 'cavalry' || cls === 'siege' ? y - 31 : y - 25;
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(ix, crownY, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Unit HP bar
  if (showAllHp || u.hp < u.maxHp) {
    const pct = Math.max(0, u.hp / u.maxHp);
    const barY = cls === 'cavalry' || cls === 'siege' ? y - 26 : y - 21;
    ctx.fillStyle = 'rgba(0,0,0,0.82)';
    ctx.fillRect(ix - 9, barY, 18, 3.2);
    ctx.fillStyle = pct > 0.55 ? '#22c55e' : pct > 0.25 ? '#eab308' : '#ef4444';
    ctx.fillRect(ix - 8.5, barY + 0.6, 17 * pct, 2);
  }
}
