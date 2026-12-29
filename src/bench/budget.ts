/** What a paid player needs: permission before each call, and a place to report its real cost. */
export interface Spending {
  /** Resolves once the worst-case cost (and optional per-model slot) is reserved; rejects if cap cannot cover it */
  hold(worstUsd: number, modelId?: string): Promise<void>;
  settle(worstUsd: number, actualUsd: number, modelId?: string): void;
}

/**
 * Holds back the worst-case cost of each call before it is sent, so the cap is never overrun. Real
 * costs are usually far below the worst case, so a call that would fit once others have reported
 * theirs waits for them instead of ending its match.
 *
 * When `maxPerModel` is set, also enforces an atomic per-model in-flight concurrency cap across all
 * parallel matches without head-of-line blocking other models or wasting budget holds.
 */
export class Budget implements Spending {
  spentUsd = 0;
  private heldUsd = 0;
  private readonly activeByModel = new Map<string, number>();
  private readonly maxPerModel: number | null;
  private waiting: {
    worstUsd: number;
    modelId?: string;
    resolve: () => void;
    reject: (e: Error) => void;
  }[] = [];

  constructor(
    readonly capUsd: number,
    maxPerModel?: number | null
  ) {
    this.maxPerModel = maxPerModel !== undefined && maxPerModel !== null ? maxPerModel : null;
  }

  hold(worstUsd: number, modelId?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ worstUsd, modelId, resolve, reject });
      this.admit();
    });
  }

  settle(worstUsd: number, actualUsd: number, modelId?: string): void {
    this.heldUsd = Math.max(0, this.heldUsd - worstUsd);
    this.spentUsd += actualUsd;
    if (modelId) {
      const cur = this.activeByModel.get(modelId) ?? 0;
      if (cur <= 1) this.activeByModel.delete(modelId);
      else this.activeByModel.set(modelId, cur - 1);
    }
    this.admit();
  }

  /**
   * Atomically admits waiting calls that have both a free per-model slot and budget headroom.
   * Preserves FIFO fairness for budget admission while allowing other models to proceed when one
   * specific model is at its `--max-per-model` cap.
   */
  private admit(): void {
    let budgetBlocked = false;
    for (let i = 0; i < this.waiting.length; ) {
      const { worstUsd, modelId, resolve, reject } = this.waiting[i];
      // Allow for rounding left behind by adding and subtracting holds
      const free = this.capUsd - this.spentUsd + 1e-9;
      if (worstUsd > free) {
        this.waiting.splice(i, 1);
        reject(
          new Error(
            `Spending cap reached: $${this.spentUsd.toFixed(4)} of $${this.capUsd.toFixed(2)} spent, and the next call could cost up to $${worstUsd.toFixed(4)}`
          )
        );
        continue;
      }
      if (modelId && this.maxPerModel !== null && (this.activeByModel.get(modelId) ?? 0) >= this.maxPerModel) {
        i++;
        continue;
      }
      if (budgetBlocked || this.heldUsd + worstUsd > free) {
        budgetBlocked = true;
        i++;
        continue;
      }
      this.waiting.splice(i, 1);
      this.heldUsd += worstUsd;
      if (modelId) {
        this.activeByModel.set(modelId, (this.activeByModel.get(modelId) ?? 0) + 1);
      }
      resolve();
    }
  }
}
