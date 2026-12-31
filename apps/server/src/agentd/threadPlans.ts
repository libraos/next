import * as Semaphore from "effect/Semaphore";

/** What a thread knows of a plan once Engine named its tasks. */
export interface PlanInThread<End> {
  readonly tasks: ReadonlySet<string>;
  /** Whether `tasks` was all of them once. */
  readonly whole: boolean;
  /** Ends that wait for the plan's report. */
  readonly held: ReadonlyArray<End>;
  /** Tasks whose end the thread was told of, and those of them whose turn was started. */
  readonly told: ReadonlySet<string>;
  readonly reported: ReadonlySet<string>;
}

export interface ThreadPlans<End> {
  /**
   * A thread's ends are told one at a time, as the poll and a wake can both find ends of one plan.
   * Per thread, as this waits for Engine's answers.
   */
  readonly telling: Semaphore.Semaphore;
  /** Who tells an end here or is about to: until then neither the semaphore nor a plan goes. */
  users: number;
  /** By the plan's root. */
  readonly plans: Map<string, PlanInThread<End>>;
}

/** Each thread's plans, kept only while an end is left to tell. `openIn` gives its open tasks. */
export const makeThreadPlans = <End>(openIn: (threadId: string) => ReadonlySet<string>) => {
  const threads = new Map<string, ThreadPlans<End>>();
  return {
    ids: () => [...threads.keys()],
    /** Each call needs one `letGo`. */
    use: (threadId: string) => {
      const known = threads.get(threadId);
      const thread: ThreadPlans<End> = known ?? {
        telling: Semaphore.makeUnsafe(1),
        users: 0,
        plans: new Map(),
      };
      if (known === undefined) threads.set(threadId, thread);
      thread.users++;
      return thread;
    },
    /** With its last user gone, forgets the plans that hold no end and get none from an open task. */
    letGo: (threadId: string) => {
      const thread = threads.get(threadId);
      if (thread === undefined || --thread.users > 0) return;
      const open = openIn(threadId);
      for (const [planId, { whole, tasks, held }] of thread.plans) {
        // Until all its tasks were seen, any open one may be of this plan.
        const awaited = whole ? [...tasks].some((id) => open.has(id)) : open.size > 0;
        if (held.length === 0 && !awaited) thread.plans.delete(planId);
      }
      if (thread.plans.size === 0) threads.delete(threadId);
    },
    /** For a deleted thread. The semaphore stays for those who still wait for it. */
    forget: (threadId: string) => {
      const thread = threads.get(threadId);
      thread?.plans.clear();
      if (thread?.users === 0) threads.delete(threadId);
    },
  };
};
