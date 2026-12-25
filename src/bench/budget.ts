/** What a paid player needs: permission before each call, and a place to report its real cost. */
export interface Spending {
  /** Resolves once the worst-case cost is set aside; rejects when the cap cannot cover it */
  hold(worstUsd: number): Promise<void>;
  settle(worstUsd: number, actualUsd: number): void;
}

/**
 * Holds back the worst-case cost of each call before it is sent, so the cap is never overrun. Real
 * costs are usually far below the worst case, so a call that would fit once others have reported
 * theirs waits for them instead of ending its match.
 */
export class Budget implements Spending {
  spentUsd = 0;
  private heldUsd = 0;
  private waiting: { worstUsd: number; resolve: () => void; reject: (e: Error) => void }[] = [];

  constructor(readonly capUsd: number) {}

  hold(worstUsd: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ worstUsd, resolve, reject });
      this.admit();
    });
  }

  settle(worstUsd: number, actualUsd: number): void {
    this.heldUsd -= worstUsd;
    this.spentUsd += actualUsd;
    this.admit();
  }

  /** First come, first served, so an expensive model is not overtaken forever by cheap ones */
  private admit(): void {
    while (this.waiting.length > 0) {
      const { worstUsd, resolve, reject } = this.waiting[0];
      // Allow for rounding left behind by adding and subtracting holds
      const free = this.capUsd - this.spentUsd + 1e-9;
      if (worstUsd <= free && this.heldUsd + worstUsd > free) return;
      this.waiting.shift();
      if (worstUsd <= free) {
        this.heldUsd += worstUsd;
        resolve();
      } else {
        reject(
          new Error(
            `Spending cap reached: $${this.spentUsd.toFixed(4)} of $${this.capUsd.toFixed(2)} spent, and the next call could cost up to $${worstUsd.toFixed(4)}`
          )
        );
      }
    }
  }
}
