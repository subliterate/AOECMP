import { SIM_DT, stepSimulation } from './simulation';
import { Vec2, WorldState } from './types';

/** Most ticks one rendered frame may run before the match slows down instead of stalling the UI. */
const MAX_TICKS_PER_FRAME = 48;

/**
 * Turns irregular frame times into whole fixed-size simulation ticks. Frame rate and playback
 * speed only decide how soon a tick runs, never what it computes.
 */
export class SimClock {
  private backlogSec = 0;
  private previous = new Map<number, Vec2>();

  reset(): void {
    this.backlogSec = 0;
    this.previous.clear();
  }

  /**
   * Advance by `simSec` of game time, carrying any partial tick to the next call. A replay passes its
   * own `step` and the tick it ends on.
   */
  advance(world: WorldState, simSec: number, step: (world: WorldState) => void = stepSimulation, endTick = Infinity): number {
    this.backlogSec += Math.max(0, simSec);
    let ticks = 0;
    while (this.backlogSec >= SIM_DT && ticks < MAX_TICKS_PER_FRAME && !world.victory && world.tickCount < endTick) {
      this.backlogSec -= SIM_DT;
      // Only the last tick of the frame is interpolated, so only its start positions matter
      if (this.backlogSec < SIM_DT || ticks === MAX_TICKS_PER_FRAME - 1) this.capture(world);
      step(world);
      ticks++;
    }
    // Too slow to keep up: drop the excess time, so the match runs slower but computes the same ticks
    if (this.backlogSec >= SIM_DT) this.backlogSec = 0;
    return ticks;
  }

  /** Smoothed position for drawing only; never feed this back into the simulation. */
  displayPos(entity: { id: number; x: number; y: number }): Vec2 {
    const prev = this.previous.get(entity.id);
    if (!prev) return { x: entity.x, y: entity.y };
    const alpha = this.backlogSec / SIM_DT;
    return {
      x: prev.x + (entity.x - prev.x) * alpha,
      y: prev.y + (entity.y - prev.y) * alpha,
    };
  }

  private capture(world: WorldState): void {
    this.previous.clear();
    for (const u of world.units) this.previous.set(u.id, { x: u.x, y: u.y });
    for (const p of world.projectiles) this.previous.set(p.id, { x: p.x, y: p.y });
  }
}
