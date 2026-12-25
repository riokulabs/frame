// The limits that one request meets on its way through the rules. A full one still lets a repeat of what is saved pass.
import { type RouteAnswer, RouteRefusal } from "../answer.ts";
import { type LimitedBy, type LimitedRequest, TakenPlaces } from "../limits/limits.ts";
import type { FoundRoute } from "../router.ts";
import { savedChange } from "../run-change.ts";
import { checkedInputs, type RouteRun } from "../run-route.ts";

/** All routes and keys together. So nobody keeps the database at work with invented keys. */
const looks = { name: "looks for saved answers", limit: { most: 60, milliseconds: 60_000 }, isKept: true };
/** The code of a rule runs for each of them, and it can cost money. */
const passes = { name: "repeats behind a full limit", limit: { most: 10, milliseconds: 3_600_000 }, isKept: true };
/**
 * The first request can still be in a rule or a hook, and then nobody finds it yet. Whoever comes back after this time
 * does, long before the key ends.
 */
const longestAfterLook = 600;

export interface LimitedRun {
  readonly found: FoundRoute;
  readonly run: Pick<RouteRun, "caller" | "request"> &
    Pick<LimitedRequest, "counts" | "who"> & { readonly workspace?: string };
  /** Throws for whoever may not call the route. */
  rights(): Promise<void>;
}

export class RequestLimits {
  readonly #options: LimitedRun;
  readonly #places: TakenPlaces;
  #saved: RouteAnswer | RouteRefusal | undefined;

  constructor(options: LimitedRun) {
    this.#options = options;
    this.#places = new TakenPlaces({ ...options.run, workspace: options.run.workspace });
  }

  /**
   * What the route has to give without running, once a full limit let the request pass. Its key can end before the request
   * arrives there, and then the change would be made a second time.
   */
  get saved(): RouteAnswer | RouteRefusal | undefined {
    return this.#saved;
  }

  /** Throws a `RouteRefusal` over the limit. */
  async take(limited: LimitedBy): Promise<void> {
    if (this.#saved !== undefined) {
      return;
    }
    const seconds = this.#places.take(limited);
    if (seconds === undefined) {
      return;
    }
    const { found, run } = this.#options;
    if (found.route.action === undefined || run.caller?.changes.isRepeatable !== true) {
      this.#refuse(seconds);
    }
    const secondsToLook = this.#places.take(looks);
    if (secondsToLook !== undefined) {
      this.#refuse(secondsToLook);
    }
    const saved = await savedRepeat(this.#options);
    if (saved === undefined || this.#places.take(passes) !== undefined) {
      this.#refuse(Math.min(seconds, longestAfterLook));
    }
    this.#saved = saved;
  }

  /**
   * Before code of a rule runs, also a function in `by`. It can cost money, so what it may cost must not depend on whether a
   * later limit refuses the request.
   */
  codeBegins(): void {
    this.#places.keep();
  }

  #refuse(retryAfterSeconds: number): never {
    this.#places.giveBack();
    throw new RouteRefusal({ code: "limit.exceeded", retryAfterSeconds });
  }
}

/** Nothing also for somebody without the right, and for a wrong input: they hear only of the limit. */
async function savedRepeat({ found, run, rights }: LimitedRun): Promise<RouteAnswer | RouteRefusal | undefined> {
  const { route } = found;
  const { caller, request } = run;
  if (route.action === undefined || caller === undefined) {
    return undefined;
  }
  try {
    await rights();
    return await savedChange(route, route.action, caller.changes, await checkedInputs(found, request));
  } catch (error) {
    if (error instanceof RouteRefusal) {
      return undefined;
    }
    throw error;
  }
}
