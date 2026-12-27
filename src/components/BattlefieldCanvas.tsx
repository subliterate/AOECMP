import React, { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  Heart,
  Layers,
  Maximize2,
  Navigation,
  Shield,
  Swords,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CIVILIZATIONS } from '../data/civilizations';
import { AGE_ROMAN, BUILDING_DEFS, UNIT_DEFS } from '../engine/constants';
import { SimClock } from '../engine/simClock';
import { BuildingEntity, UnitEntity, WorldState } from '../engine/types';
import { getIsoWorldBounds, isoToWorld, worldToIso } from '../render/isoMath';
import {
  drawIsoBuilding,
  drawIsoRelic,
  drawIsoResource,
  drawIsoUnit,
} from '../render/isoSprites';
import { buildTerrainCache, TerrainCache } from '../render/terrainCache';
import { ProviderLogo } from './ProviderLogo';

interface BattlefieldCanvasProps {
  worldRef: React.MutableRefObject<WorldState>;
  simClock: SimClock;
  fogPerspective: 'god' | 0 | 1 | 2;
  onFogPerspectiveChange: (val: 'god' | 0 | 1 | 2) => void;
  autoDirector: boolean;
  onToggleAutoDirector: () => void;
  focusRequest: { x: number; y: number; zoom?: number; seq: number } | null;
  drawerOpen: boolean;
  drawerWide?: boolean;
}

interface SelectedInfo {
  kind: 'unit' | 'building';
  id: number;
}

interface RenderItem {
  depth: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

export const BattlefieldCanvas: React.FC<BattlefieldCanvasProps> = ({
  worldRef,
  simClock,
  fogPerspective,
  onFogPerspectiveChange,
  autoDirector,
  onToggleAutoDirector,
  focusRequest,
  drawerOpen,
  drawerWide = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const terrainCacheRef = useRef<TerrainCache | null>(null);
  const keysDownRef = useRef<Set<string>>(new Set());

  const cameraRef = useRef({
    ix: 0,
    iy: 650,
    zoom: 1.15,
    targetIx: 0,
    targetIy: 650,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    camStartIx: 0,
    camStartIy: 0,
    initializedSeed: -1,
  });

  const [showVectors, setShowVectors] = useState(true);
  const [showTerritory, setShowTerritory] = useState(true);
  const [showAllHp, setShowAllHp] = useState(false);
  const [selected, setSelected] = useState<SelectedInfo | null>(null);
  const [zoomPct, setZoomPct] = useState(115);

  // Smooth WASD / Arrow Keys RTS Camera Panning
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      keysDownRef.current.add(e.key.toLowerCase());
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysDownRef.current.delete(e.key.toLowerCase());
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  // React to external camera jump requests (clicking empire scoreboard, feed event, hotkeys 1/2/3/0)
  useEffect(() => {
    if (!focusRequest) return;
    const iso = worldToIso(focusRequest.x, focusRequest.y);
    cameraRef.current.targetIx = iso.ix;
    cameraRef.current.targetIy = iso.iy;
    cameraRef.current.ix = iso.ix;
    cameraRef.current.iy = iso.iy;
    if (focusRequest.zoom !== undefined) {
      cameraRef.current.zoom = focusRequest.zoom;
      setZoomPct(Math.round(focusRequest.zoom * 100));
    }
  }, [focusRequest]);

  // Main 60fps Full-Resolution 2.5D Isometric Render Loop
  useEffect(() => {
    let rafId = 0;

    const render = () => {
      const world = worldRef.current;
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container || !world) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const nowSec = performance.now() * 0.001;
      const bounds = getIsoWorldBounds(world.width, world.height);

      // Rebuild terrain cache when a new map/seed starts
      if (!terrainCacheRef.current || terrainCacheRef.current.seedNumber !== world.seedNumber) {
        terrainCacheRef.current = buildTerrainCache(world);
      }

      const cam = cameraRef.current;
      if (cam.initializedSeed !== world.seedNumber) {
        // Start at authentic Age of Empires II gameplay resolution centered on Empire 1's Town Center!
        const startIso = worldToIso(world.players[0].baseCenter.x, world.players[0].baseCenter.y);
        cam.ix = startIso.ix;
        cam.iy = startIso.iy;
        cam.targetIx = startIso.ix;
        cam.targetIy = startIso.iy;
        cam.zoom = 1.18;
        setZoomPct(118);
        cam.initializedSeed = world.seedNumber;
      }

      // WASD / Arrow Key panning
      const keys = keysDownRef.current;
      const panSpeed = 14 / Math.max(0.4, cam.zoom);
      if (keys.has('w') || keys.has('arrowup')) cam.iy -= panSpeed;
      if (keys.has('s') || keys.has('arrowdown')) cam.iy += panSpeed;
      if (keys.has('a') || keys.has('arrowleft')) cam.ix -= panSpeed;
      if (keys.has('d') || keys.has('arrowright')) cam.ix += panSpeed;

      // Auto-Director smoothly glides toward live battles when enabled
      if (
        autoDirector &&
        !cam.dragging &&
        keys.size === 0 &&
        world.lastBattlePos &&
        world.timeSec - world.lastBattleAt < 8
      ) {
        const battleIso = worldToIso(world.lastBattlePos.x, world.lastBattlePos.y);
        cam.targetIx = battleIso.ix;
        cam.targetIy = battleIso.iy;
        cam.ix += (cam.targetIx - cam.ix) * 0.032;
        cam.iy += (cam.targetIy - cam.iy) * 0.032;
      }

      // Clamp camera cleanly within isometric bounds
      cam.ix = Math.max(bounds.minX - 180, Math.min(bounds.maxX + 180, cam.ix));
      cam.iy = Math.max(bounds.minY - 120, Math.min(bounds.maxY + 140, cam.iy));

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (canvas.width !== Math.floor(cw * dpr) || canvas.height !== Math.floor(ch * dpr)) {
        canvas.width = Math.floor(cw * dpr);
        canvas.height = Math.floor(ch * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Deep dark parchment/obsidian void outside isometric world
      const voidGrad = ctx.createRadialGradient(cw * 0.5, ch * 0.5, 100, cw * 0.5, ch * 0.5, Math.max(cw, ch) * 0.78);
      voidGrad.addColorStop(0, '#0f161f');
      voidGrad.addColorStop(1, '#05070b');
      ctx.fillStyle = voidGrad;
      ctx.fillRect(0, 0, cw, ch);

      // Apply Isometric Camera Transform
      ctx.translate(cw * 0.5, ch * 0.5);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.ix, -cam.iy);

      // 1. Draw Cached High-Resolution Isometric Terrain
      const cache = terrainCacheRef.current;
      if (cache) {
        ctx.drawImage(
          cache.canvas,
          cache.originX,
          cache.originY,
          cache.canvas.width / cache.scale,
          cache.canvas.height / cache.scale
        );
      }

      // Helper for Fog Visibility check when spectating a single model
      const isVisibleToSpec = (wx: number, wy: number): boolean => {
        if (fogPerspective === 'god') return true;
        const p = world.players[fogPerspective];
        const col = Math.max(0, Math.min(world.fogCols - 1, Math.floor((wx / world.width) * world.fogCols)));
        const row = Math.max(0, Math.min(world.fogRows - 1, Math.floor((wy / world.height) * world.fogRows)));
        return p.fogGrid[row * world.fogCols + col] === 2;
      };

      // 2. Soft Isometric Territory Influence Ellipses
      if (showTerritory) {
        for (const b of world.buildings) {
          if (!b.complete) continue;
          if (fogPerspective !== 'god' && b.ownerId !== fogPerspective && !isVisibleToSpec(b.x, b.y)) continue;
          const p = worldToIso(b.x, b.y);
          const color = world.players[b.ownerId].config.teamColor;
          const rx = b.type === 'castle' || b.type === 'wonder' ? 190 : b.type === 'town_center' ? 160 : 78;
          const ry = rx * 0.52;
          ctx.save();
          ctx.translate(p.ix, p.iy);
          ctx.scale(1, ry / rx);
          const grad = ctx.createRadialGradient(0, 0, 10, 0, 0, rx);
          grad.addColorStop(0, `${color}2b`);
          grad.addColorStop(1, `${color}00`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // 3. Optional AI Tactical Vectors (dashed attack lines)
      if (showVectors) {
        ctx.save();
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1.4;
        for (const u of world.units) {
          if (u.state !== 'attacking' || !u.targetPos) continue;
          if (fogPerspective !== 'god' && u.ownerId !== fogPerspective) continue;
          if (u.id % 3 !== 0) continue;
          const a = worldToIso(u.x, u.y);
          const b = worldToIso(u.targetPos.x, u.targetPos.y);
          ctx.strokeStyle = `${world.players[u.ownerId].config.teamColorLight}60`;
          ctx.beginPath();
          ctx.moveTo(a.ix, a.iy);
          ctx.lineTo(b.ix, b.iy);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 4. Painter-Sorted 2.5D Isometric Render Queue (Back-to-Front by depth = wx + wy!)
      const renderItems: RenderItem[] = [];

      // Viewport culling bounds in iso space for blazing 60fps
      const halfVisW = (cw * 0.5) / cam.zoom + 140;
      const halfVisH = (ch * 0.5) / cam.zoom + 160;
      const inView = (ix: number, iy: number) =>
        ix >= cam.ix - halfVisW &&
        ix <= cam.ix + halfVisW &&
        iy >= cam.iy - halfVisH &&
        iy <= cam.iy + halfVisH;

      for (const n of world.resourceNodes) {
        const p = worldToIso(n.x, n.y);
        if (!inView(p.ix, p.iy)) continue;
        renderItems.push({
          depth: n.x + n.y,
          draw: (c) => drawIsoResource(c, n, p.ix, p.iy, nowSec),
        });
      }

      for (const relic of world.relics) {
        if (relic.garrisonBuildingId !== null) continue;
        const p = worldToIso(relic.x, relic.y);
        if (!inView(p.ix, p.iy)) continue;
        renderItems.push({
          depth: relic.x + relic.y,
          draw: (c) => drawIsoRelic(c, relic, p.ix, p.iy, nowSec),
        });
      }

      for (const b of world.buildings) {
        if (fogPerspective !== 'god' && b.ownerId !== fogPerspective && !isVisibleToSpec(b.x, b.y)) continue;
        const p = worldToIso(b.x, b.y);
        if (!inView(p.ix, p.iy)) continue;
        const owner = world.players[b.ownerId];
        const isSel = selected?.kind === 'building' && selected.id === b.id;
        renderItems.push({
          depth: b.x + b.y,
          draw: (c) => drawIsoBuilding(c, b, owner, p.ix, p.iy, nowSec, isSel, showAllHp),
        });
      }

      for (const u of world.units) {
        if (fogPerspective !== 'god' && u.ownerId !== fogPerspective && !isVisibleToSpec(u.x, u.y)) continue;
        const pos = simClock.displayPos(u);
        const p = worldToIso(pos.x, pos.y);
        if (!inView(p.ix, p.iy)) continue;
        const owner = world.players[u.ownerId];
        const isSel = selected?.kind === 'unit' && selected.id === u.id;
        renderItems.push({
          depth: pos.x + pos.y,
          draw: (c) => drawIsoUnit(c, u, owner, p.ix, p.iy, nowSec, isSel, showAllHp),
        });
      }

      renderItems.sort((a, b) => a.depth - b.depth);
      for (const item of renderItems) {
        item.draw(ctx);
      }

      // 5. Isometric Parabolic Projectiles (Arrows, Bolts, Flaming Boulders)
      for (const proj of world.projectiles) {
        if (fogPerspective !== 'god' && proj.ownerId !== fogPerspective && !isVisibleToSpec(proj.x, proj.y)) continue;
        const sIso = worldToIso(proj.startX, proj.startY);
        const tIso = worldToIso(proj.targetX, proj.targetY);
        const pos = simClock.displayPos(proj);
        const curIso = worldToIso(pos.x, pos.y);
        const arcHeight =
          proj.kind === 'trebuchet_shot'
            ? 85
            : proj.kind === 'boulder'
              ? 46
              : 24;
        const lift = Math.sin(Math.min(1, proj.progress) * Math.PI) * arcHeight;
        const px = curIso.ix;
        const py = curIso.iy - lift;

        if (proj.kind === 'boulder' || proj.kind === 'trebuchet_shot') {
          // Ground shadow under flying boulder
          ctx.fillStyle = 'rgba(0,0,0,0.32)';
          ctx.beginPath();
          ctx.ellipse(curIso.ix, curIso.iy, 5, 2.6, 0, 0, Math.PI * 2);
          ctx.fill();

          if (proj.kind === 'trebuchet_shot') {
            // Glowing fiery trail
            ctx.fillStyle = 'rgba(249, 115, 22, 0.55)';
            ctx.beginPath();
            ctx.arc(px, py, 8.5, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = proj.kind === 'trebuchet_shot' ? '#fef08a' : '#cbd5e1';
          ctx.beginPath();
          ctx.arc(px, py, proj.kind === 'trebuchet_shot' ? 4.8 : 3.6, 0, Math.PI * 2);
          ctx.fill();
        } else if (proj.kind === 'flaming_bolt') {
          const angle = Math.atan2(tIso.iy - sIso.iy, tIso.ix - sIso.ix);
          ctx.strokeStyle = '#f97316';
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(px - Math.cos(angle) * 10, py - Math.sin(angle) * 10);
          ctx.lineTo(px + Math.cos(angle) * 6, py + Math.sin(angle) * 6);
          ctx.stroke();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(px + Math.cos(angle) * 5, py + Math.sin(angle) * 5, 2.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const angle = Math.atan2(tIso.iy - sIso.iy, tIso.ix - sIso.ix);
          ctx.strokeStyle = '#fef3c7';
          ctx.lineWidth = proj.kind === 'bolt' ? 2.1 : 1.4;
          ctx.beginPath();
          ctx.moveTo(px - Math.cos(angle) * 7, py - Math.sin(angle) * 7);
          ctx.lineTo(px + Math.cos(angle) * 6, py + Math.sin(angle) * 6);
          ctx.stroke();
        }
      }

      // 6. Combat & Milestone Visual Effects (Explosions, Age Up Sunbeams, Relic Bursts)
      for (const fx of world.effects) {
        const p = worldToIso(fx.x, fx.y);
        const t = fx.age / fx.maxAge;
        const alpha = Math.max(0, 1 - t);
        ctx.save();
        ctx.globalAlpha = alpha;
        if (fx.kind === 'age_up' || fx.kind === 'relic_capture') {
          ctx.strokeStyle = fx.color;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.ellipse(p.ix, p.iy, 24 + fx.radius * t, (24 + fx.radius * t) * 0.52, 0, 0, Math.PI * 2);
          ctx.stroke();
          if (fx.label) {
            ctx.font = 'bold 16px Cinzel, serif';
            ctx.fillStyle = '#fef08a';
            ctx.strokeStyle = 'rgba(0,0,0,0.85)';
            ctx.lineWidth = 3;
            ctx.textAlign = 'center';
            ctx.strokeText(fx.label, p.ix, p.iy - 42 - t * 38);
            ctx.fillText(fx.label, p.ix, p.iy - 42 - t * 38);
          }
        } else if (fx.kind === 'bounty_pop' && fx.label) {
          ctx.font = 'bold 12px JetBrains Mono, monospace';
          ctx.fillStyle = fx.color;
          ctx.strokeStyle = 'rgba(0,0,0,0.88)';
          ctx.lineWidth = 2.6;
          ctx.textAlign = 'center';
          ctx.strokeText(fx.label, p.ix, p.iy - 22 - t * 28);
          ctx.fillText(fx.label, p.ix, p.iy - 22 - t * 28);
        } else if (fx.kind === 'explosion' || fx.kind === 'building_collapse') {
          ctx.fillStyle = fx.color;
          ctx.beginPath();
          ctx.ellipse(p.ix, p.iy, fx.radius * (0.35 + t * 0.7), fx.radius * (0.35 + t * 0.7) * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = fx.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.ellipse(p.ix, p.iy, fx.radius * (0.4 + t * 0.8), fx.radius * (0.4 + t * 0.8) * 0.55, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 7. Crisp Unoccluded Floating Empire Nameplates above Town Centers & Wonders
      const invScale = Math.max(0.85, Math.min(1.65, 1.05 / Math.max(0.45, cam.zoom)));
      for (const b of world.buildings) {
        if (b.type !== 'town_center' && b.type !== 'wonder') continue;
        if (fogPerspective !== 'god' && b.ownerId !== fogPerspective && !isVisibleToSpec(b.x, b.y)) continue;
        const p = worldToIso(b.x, b.y);
        const owner = world.players[b.ownerId];
        const label =
          b.type === 'wonder'
            ? `★ ${owner.model.shortName} WONDER`
            : `${owner.model.shortName} • Age ${AGE_ROMAN[owner.age]}`;
        const fontPx = Math.round(11.5 * invScale);
        const padX = 8 * invScale;
        const boxH = 19 * invScale;
        ctx.font = `700 ${fontPx}px Inter, sans-serif`;
        const tw = ctx.measureText(label).width + padX * 2;
        const bx = p.ix - tw * 0.5;
        const by = p.iy - (b.type === 'wonder' ? 76 : 52) - boxH;

        ctx.fillStyle = 'rgba(10, 14, 22, 0.88)';
        ctx.strokeStyle = b.type === 'wonder' ? '#facc15' : owner.config.teamColor;
        ctx.lineWidth = 1.5 * invScale;
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, boxH, 5 * invScale);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = b.type === 'wonder' ? '#fef08a' : '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, p.ix, by + boxH * 0.52);
        ctx.textBaseline = 'alphabetic';
      }

      // 8. Isometric Diamond Fog-of-War Shroud when spectating a single AI model
      if (fogPerspective !== 'god') {
        const p = world.players[fogPerspective];
        const cellW = world.width / world.fogCols;
        const cellH = world.height / world.fogRows;
        for (let r = 0; r < world.fogRows; r++) {
          for (let c = 0; c < world.fogCols; c++) {
            const val = p.fogGrid[r * world.fogCols + c];
            if (val === 2) continue;
            const p0 = worldToIso(c * cellW, r * cellH);
            const p1 = worldToIso((c + 1) * cellW, r * cellH);
            const p2 = worldToIso((c + 1) * cellW, (r + 1) * cellH);
            const p3 = worldToIso(c * cellW, (r + 1) * cellH);
            ctx.fillStyle = val === 0 ? 'rgba(6, 9, 14, 0.93)' : 'rgba(10, 14, 22, 0.48)';
            ctx.beginPath();
            ctx.moveTo(p0.ix, p0.iy);
            ctx.lineTo(p1.ix, p1.iy);
            ctx.lineTo(p2.ix, p2.iy);
            ctx.lineTo(p3.ix, p3.iy);
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      ctx.restore();

      // 9. Render Authentic AoE II Rotated Diamond Isometric Minimap!
      const mm = minimapRef.current;
      if (mm) {
        const mctx = mm.getContext('2d');
        if (mctx) {
          const mw = mm.width;
          const mh = mm.height;
          mctx.clearRect(0, 0, mw, mh);

          const mapToMini = (wx: number, wy: number) => {
            const iso = worldToIso(wx, wy);
            const nx = (iso.ix - bounds.minX) / bounds.isoW;
            const ny = (iso.iy - bounds.minY) / bounds.isoH;
            return { x: 8 + nx * (mw - 16), y: 8 + ny * (mh - 16) };
          };

          // Diamond Clip & Background
          const mTop = mapToMini(0, 0);
          const mRight = mapToMini(world.width, 0);
          const mBottom = mapToMini(world.width, world.height);
          const mLeft = mapToMini(0, world.height);

          mctx.save();
          mctx.beginPath();
          mctx.moveTo(mTop.x, mTop.y);
          mctx.lineTo(mRight.x, mRight.y);
          mctx.lineTo(mBottom.x, mBottom.y);
          mctx.lineTo(mLeft.x, mLeft.y);
          mctx.closePath();
          mctx.fillStyle = '#334d26';
          mctx.fill();
          mctx.clip();

          // Water tiles on minimap
          const cellW = world.width / world.fogCols;
          const cellH = world.height / world.fogRows;
          for (let r = 0; r < world.fogRows; r++) {
            for (let c = 0; c < world.fogCols; c++) {
              if (world.terrain[r * world.fogCols + c] === 2) {
                const mp = mapToMini((c + 0.5) * cellW, (r + 0.5) * cellH);
                mctx.fillStyle = '#1e6087';
                mctx.fillRect(mp.x - 2, mp.y - 1.5, 4, 3);
              }
            }
          }

          // Resources (Wood & Gold)
          for (const n of world.resourceNodes) {
            if (n.type !== 'gold' && n.type !== 'wood') continue;
            const mp = mapToMini(n.x, n.y);
            mctx.fillStyle = n.type === 'gold' ? '#facc15' : '#1b4724';
            mctx.fillRect(mp.x - 1, mp.y - 1, 2.2, 2.2);
          }

          // Sacred Relics
          mctx.fillStyle = '#fef08a';
          for (const rel of world.relics) {
            if (rel.garrisonBuildingId !== null) continue;
            const mp = mapToMini(rel.x, rel.y);
            mctx.fillRect(mp.x - 2, mp.y - 2, 4, 4);
          }

          // Buildings & Units
          for (const b of world.buildings) {
            const mp = mapToMini(b.x, b.y);
            mctx.fillStyle = world.players[b.ownerId].config.teamColor;
            const sz = b.type === 'town_center' || b.type === 'castle' || b.type === 'wonder' ? 5 : 3;
            mctx.fillRect(mp.x - sz * 0.5, mp.y - sz * 0.5, sz, sz);
          }
          for (const u of world.units) {
            const mp = mapToMini(u.x, u.y);
            mctx.fillStyle = world.players[u.ownerId].config.teamColorLight;
            mctx.fillRect(mp.x - 1, mp.y - 1, 2, 2);
          }

          // Active battle flare ping
          if (world.lastBattlePos && world.timeSec - world.lastBattleAt < 4) {
            const bp = mapToMini(world.lastBattlePos.x, world.lastBattlePos.y);
            const pulse = 0.5 + 0.5 * Math.sin(nowSec * 9);
            mctx.strokeStyle = '#f97316';
            mctx.lineWidth = 1.6;
            mctx.beginPath();
            mctx.arc(bp.x, bp.y, 4 + pulse * 5, 0, Math.PI * 2);
            mctx.stroke();
          }

          // Live Camera Viewport Rectangle on Diamond Minimap
          const viewIsoW = cw / cam.zoom;
          const viewIsoH = ch / cam.zoom;
          const vx = 8 + ((cam.ix - viewIsoW * 0.5 - bounds.minX) / bounds.isoW) * (mw - 16);
          const vy = 8 + ((cam.iy - viewIsoH * 0.5 - bounds.minY) / bounds.isoH) * (mh - 16);
          const vw = (viewIsoW / bounds.isoW) * (mw - 16);
          const vh = (viewIsoH / bounds.isoH) * (mh - 16);
          mctx.strokeStyle = 'rgba(254, 240, 138, 0.92)';
          mctx.lineWidth = 1.4;
          mctx.strokeRect(vx, vy, vw, vh);

          mctx.restore();

          // Gold Diamond Bezel Outline
          mctx.strokeStyle = 'rgba(212, 175, 55, 0.72)';
          mctx.lineWidth = 2;
          mctx.beginPath();
          mctx.moveTo(mTop.x, mTop.y);
          mctx.lineTo(mRight.x, mRight.y);
          mctx.lineTo(mBottom.x, mBottom.y);
          mctx.lineTo(mLeft.x, mLeft.y);
          mctx.closePath();
          mctx.stroke();
        }
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [worldRef, simClock, fogPerspective, autoDirector, showVectors, showTerritory, showAllHp, selected]);

  // Pointer Pan / Click Selection (accurate inverse isometric hit testing!)
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cam = cameraRef.current;
    cam.dragging = true;
    cam.dragStartX = e.clientX;
    cam.dragStartY = e.clientY;
    cam.camStartIx = cam.ix;
    cam.camStartIy = cam.iy;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cam = cameraRef.current;
    if (!cam.dragging) return;
    const dx = (e.clientX - cam.dragStartX) / cam.zoom;
    const dy = (e.clientY - cam.dragStartY) / cam.zoom;
    cam.ix = cam.camStartIx - dx;
    cam.iy = cam.camStartIy - dy;
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const cam = cameraRef.current;
    const moved = Math.hypot(e.clientX - cam.dragStartX, e.clientY - cam.dragStartY);
    cam.dragging = false;

    if (moved < 5 && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const clickIx = (sx - rect.width * 0.5) / cam.zoom + cam.ix;
      const clickIy = (sy - rect.height * 0.5) / cam.zoom + cam.iy;
      const world = worldRef.current;

      // Hit-test units in iso space first (allowing slight vertical offset for sprite height)
      const hitUnit = world.units.find((u) => {
        const p = worldToIso(u.x, u.y);
        return Math.hypot(p.ix - clickIx, p.iy - 8 - clickIy) < 16;
      });
      if (hitUnit) {
        setSelected({ kind: 'unit', id: hitUnit.id });
        return;
      }

      const hitBuilding = world.buildings.find((b) => {
        const p = worldToIso(b.x, b.y);
        return Math.hypot(p.ix - clickIx, p.iy - 14 - clickIy) < b.radius * 1.15;
      });
      if (hitBuilding) {
        setSelected({ kind: 'building', id: hitBuilding.id });
        return;
      }

      setSelected(null);
    }
  };

  // Cursor-anchored smooth RTS zoom
  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const cam = cameraRef.current;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left - rect.width * 0.5;
    const sy = e.clientY - rect.top - rect.height * 0.5;
    const beforeIx = sx / cam.zoom + cam.ix;
    const beforeIy = sy / cam.zoom + cam.iy;

    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    cam.zoom = Math.max(0.38, Math.min(2.6, cam.zoom * factor));
    cam.ix = beforeIx - sx / cam.zoom;
    cam.iy = beforeIy - sy / cam.zoom;
    setZoomPct(Math.round(cam.zoom * 100));
  };

  const setZoomAbsolute = (z: number) => {
    const cam = cameraRef.current;
    cam.zoom = Math.max(0.38, Math.min(2.6, z));
    setZoomPct(Math.round(cam.zoom * 100));
  };

  const fitFullMap = () => {
    const world = worldRef.current;
    const container = containerRef.current;
    const bounds = getIsoWorldBounds(world.width, world.height);
    const cam = cameraRef.current;
    cam.ix = bounds.centerX;
    cam.iy = bounds.centerY;
    if (container) {
      const z = Math.min(
        (container.clientWidth - 40) / bounds.isoW,
        (container.clientHeight - 80) / bounds.isoH
      );
      setZoomAbsolute(Math.max(0.38, Math.min(1.0, z)));
    }
  };

  const handleMinimapInteract = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = (e.clientX - rect.left - 8) / (rect.width - 16);
    const ry = (e.clientY - rect.top - 8) / (rect.height - 16);
    const bounds = getIsoWorldBounds(worldRef.current.width, worldRef.current.height);
    const targetIx = bounds.minX + Math.max(0, Math.min(1, rx)) * bounds.isoW;
    const targetIy = bounds.minY + Math.max(0, Math.min(1, ry)) * bounds.isoH;
    // Also sanity clamp into diamond world
    const wPos = isoToWorld(targetIx, targetIy);
    const clampedIso = worldToIso(
      Math.max(0, Math.min(worldRef.current.width, wPos.wx)),
      Math.max(0, Math.min(worldRef.current.height, wPos.wy))
    );
    cameraRef.current.ix = clampedIso.ix;
    cameraRef.current.iy = clampedIso.iy;
  };

  const world = worldRef.current;
  let inspectedUnit: UnitEntity | undefined;
  let inspectedBuilding: BuildingEntity | undefined;
  if (selected?.kind === 'unit') {
    inspectedUnit = world.units.find((u) => u.id === selected.id);
  } else if (selected?.kind === 'building') {
    inspectedBuilding = world.buildings.find((b) => b.id === selected.id);
  }

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full bg-[#06090e] select-none overflow-hidden"
    >
      <canvas
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          cameraRef.current.dragging = false;
        }}
        onWheel={handleWheel}
        className="w-full h-full cursor-grab active:cursor-grabbing block"
      />

      {/* Top-Left Floating AoE II Camera & Fog Controls */}
      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 z-10">
        <div className="flex items-center bg-slate-950/82 backdrop-blur-md border border-amber-500/30 rounded-lg p-1 gap-1 shadow-xl">
          <Eye className="w-3.5 h-3.5 text-amber-400 ml-1.5 mr-0.5" />
          {(['god', 0, 1, 2] as const).map((mode) => {
            const active = fogPerspective === mode;
            const label = mode === 'god' ? 'God View' : `P${mode + 1} Fog`;
            const dotColor = mode === 'god' ? '#eab308' : world.players[mode].config.teamColor;
            return (
              <button
                key={String(mode)}
                onClick={() => onFogPerspectiveChange(mode)}
                className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1.5 transition cursor-pointer ${
                  active
                    ? 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
                    : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
                }`}
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: dotColor }} />
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center bg-slate-950/82 backdrop-blur-md border border-slate-700/70 rounded-lg p-1 gap-1 shadow-xl">
          <button
            onClick={onToggleAutoDirector}
            title="Auto-Director glides camera to active combat"
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
              autoDirector
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Crosshair className="w-3 h-3" />
            Director
          </button>
          <button
            onClick={() => setShowVectors((v) => !v)}
            title="Toggle AI Attack Vectors"
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
              showVectors
                ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Navigation className="w-3 h-3" />
            Vectors
          </button>
          <button
            onClick={() => setShowTerritory((v) => !v)}
            title="Toggle Territory Influence"
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
              showTerritory
                ? 'bg-purple-500/20 text-purple-300 border border-purple-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Layers className="w-3 h-3" />
            Territory
          </button>
          <button
            onClick={() => setShowAllHp((v) => !v)}
            title="Always Show Health Bars"
            className={`px-2 py-1 rounded text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
              showAllHp
                ? 'bg-rose-500/20 text-rose-300 border border-rose-400/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Heart className="w-3 h-3" />
            HP
          </button>
        </div>

        {/* Zoom Controls + Camera Presets */}
        <div className="flex items-center gap-1 bg-slate-950/82 backdrop-blur-md border border-slate-700/70 rounded-lg p-1 shadow-xl">
          <button
            onClick={() => setZoomAbsolute(cameraRef.current.zoom * 0.84)}
            className="p-1 text-slate-300 hover:text-amber-300 hover:bg-slate-800 rounded cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono-num text-[11px] text-amber-200 px-1 min-w-[38px] text-center">
            {zoomPct}%
          </span>
          <button
            onClick={() => setZoomAbsolute(cameraRef.current.zoom * 1.18)}
            className="p-1 text-slate-300 hover:text-amber-300 hover:bg-slate-800 rounded cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setZoomAbsolute(1.55)}
            className="px-1.5 py-0.5 text-[10px] rounded bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-amber-200 cursor-pointer"
            title="Close-Up Battle Camera"
          >
            Close
          </button>
          <button
            onClick={() => setZoomAbsolute(1.15)}
            className="px-1.5 py-0.5 text-[10px] rounded bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-amber-200 cursor-pointer"
            title="Classic AoE Game Zoom"
          >
            Game
          </button>
          <button
            onClick={fitFullMap}
            className="p-1 text-slate-300 hover:text-amber-300 hover:bg-slate-800 rounded cursor-pointer"
            title="Fit Entire Isometric Map"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom-Left Authentic AoE II Selected Unit / Building Command Card */}
      <div className="absolute bottom-3 left-3 z-10 flex flex-col gap-2 max-w-[330px]">
        {(inspectedUnit || inspectedBuilding) ? (
          <div className="imperial-panel rounded-xl px-3.5 py-3 text-xs shadow-2xl border-amber-500/45 backdrop-blur-md">
            {inspectedUnit && (() => {
              const owner = world.players[inspectedUnit.ownerId];
              const pct = Math.max(0, Math.min(100, (inspectedUnit.hp / inspectedUnit.maxHp) * 100));
              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ProviderLogo provider={owner.model.provider} size={16} />
                      <div>
                        <div className="font-display font-bold text-amber-100 text-sm leading-tight">
                          {UNIT_DEFS[inspectedUnit.type].name}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {owner.model.shortName} • {CIVILIZATIONS[owner.resolvedCiv].name}
                        </div>
                      </div>
                    </div>
                    <span
                      className="px-2 py-0.5 rounded text-[10px] font-bold text-slate-950 capitalize"
                      style={{ backgroundColor: owner.config.teamColorLight }}
                    >
                      {inspectedUnit.state.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-700">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: pct > 55 ? '#22c55e' : pct > 25 ? '#eab308' : '#ef4444',
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 font-mono-num text-[11px] text-center">
                    <div className="bg-slate-950/80 rounded px-1.5 py-1 border border-slate-800">
                      <div className="text-[9px] text-slate-500">HP</div>
                      <div className="text-emerald-300 font-bold">{Math.ceil(inspectedUnit.hp)}</div>
                    </div>
                    <div className="bg-slate-950/80 rounded px-1.5 py-1 border border-slate-800">
                      <div className="text-[9px] text-slate-500 flex items-center justify-center gap-0.5">
                        <Swords className="w-2.5 h-2.5" /> ATK
                      </div>
                      <div className="text-rose-300 font-bold">{inspectedUnit.attack}</div>
                    </div>
                    <div className="bg-slate-950/80 rounded px-1.5 py-1 border border-slate-800">
                      <div className="text-[9px] text-slate-500 flex items-center justify-center gap-0.5">
                        <Shield className="w-2.5 h-2.5" /> ARM
                      </div>
                      <div className="text-sky-300 font-bold">{inspectedUnit.armor}</div>
                    </div>
                    <div className="bg-slate-950/80 rounded px-1.5 py-1 border border-slate-800">
                      <div className="text-[9px] text-slate-500">KILLS</div>
                      <div className="text-amber-300 font-bold">{inspectedUnit.kills}</div>
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-400 italic line-clamp-2 border-t border-slate-800 pt-1.5">
                    &ldquo;{owner.lastThought}&rdquo;
                  </div>
                </div>
              );
            })()}
            {inspectedBuilding && (() => {
              const owner = world.players[inspectedBuilding.ownerId];
              const pct = Math.max(0, Math.min(100, (inspectedBuilding.hp / inspectedBuilding.maxHp) * 100));
              return (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ProviderLogo provider={owner.model.provider} size={16} />
                      <div>
                        <div className="font-display font-bold text-amber-100 text-sm leading-tight">
                          {BUILDING_DEFS[inspectedBuilding.type].name}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {owner.model.shortName} • {CIVILIZATIONS[owner.resolvedCiv].name}
                        </div>
                      </div>
                    </div>
                    <span
                      className="px-2 py-0.5 rounded text-[10px] font-bold text-slate-950"
                      style={{ backgroundColor: owner.config.teamColorLight }}
                    >
                      {inspectedBuilding.complete ? 'ACTIVE' : `${Math.round(inspectedBuilding.buildProgress * 100)}%`}
                    </span>
                  </div>
                  <div className="h-2 bg-slate-900 rounded-full overflow-hidden border border-slate-700">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: pct > 55 ? '#22c55e' : pct > 25 ? '#eab308' : '#ef4444',
                      }}
                    />
                  </div>
                  <div className="font-mono-num text-[11px] text-slate-300 flex justify-between">
                    <span>HP {Math.ceil(inspectedBuilding.hp)}/{inspectedBuilding.maxHp}</span>
                    {inspectedBuilding.queue.length > 0 && (
                      <span className="text-amber-300">
                        Training: {UNIT_DEFS[inspectedBuilding.queue[0].unitType].name} ({inspectedBuilding.queue.length})
                      </span>
                    )}
                    {inspectedBuilding.garrisonedRelics.length > 0 && (
                      <span className="text-yellow-300">
                        ★ {inspectedBuilding.garrisonedRelics.length} Relic(s)
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 italic line-clamp-2 border-t border-slate-800 pt-1.5">
                    &ldquo;{owner.lastThought}&rdquo;
                  </div>
                </div>
              );
            })()}
          </div>
        ) : (
          <div className="bg-slate-950/70 backdrop-blur-md border border-slate-800/80 rounded-lg px-2.5 py-1.5 text-[10px] text-slate-400">
            <span className="text-amber-300 font-semibold">Controls:</span> Drag or WASD to pan • Wheel to zoom • Click any unit/building • Keys <span className="font-mono-num text-slate-200">1/2/3</span> jump to empires • <span className="font-mono-num text-slate-200">F</span> fullscreen • <span className="font-mono-num text-slate-200">T</span> analytics
          </div>
        )}
      </div>

      {/* Bottom-Right Ornate Diamond Isometric Minimap (shifts cleanly when Telemetry Drawer is open!) */}
      <div
        className={`absolute bottom-3 z-10 transition-all duration-300 ${
          drawerOpen ? (drawerWide ? 'right-[698px] max-xl:right-3' : 'right-[442px]') : 'right-3'
        }`}
      >
        <div className="imperial-panel rounded-xl p-1.5 border-amber-500/50 shadow-2xl bg-slate-950/90 backdrop-blur-md">
          <canvas
            ref={minimapRef}
            width={220}
            height={130}
            onClick={handleMinimapInteract}
            onMouseMove={(e) => {
              if (e.buttons === 1) handleMinimapInteract(e);
            }}
            className="block cursor-crosshair"
            title="Click or drag diamond minimap to pan camera"
          />
          <div className="px-2 pt-0.5 text-[9px] uppercase tracking-wider text-amber-300/85 flex justify-between font-mono-num border-t border-amber-500/20">
            <span>{world.config.mapType.replace('_', ' ')}</span>
            <span>RELICS {world.relics.filter((r) => r.ownerId !== null).length}/5</span>
          </div>
        </div>
      </div>
    </div>
  );
};
