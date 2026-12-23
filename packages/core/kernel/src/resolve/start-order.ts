// In which order plugins start, and which of them wait for each other (RFC 11 rules 1 to 5).
import type { Resolution, ResolveProblem } from "@unpublished/contracts";

export type Circle = NonNullable<ResolveProblem["circle"]>;

/** For each plugin, the plugins that it needs, sorted, and the first capability that it needs from each. */
type Needed = ReadonlyMap<string, readonly (readonly [provider: string, capability: string])[]>;

/** `resolution` has to come from `resolve`, which refuses circles and sorts the needs by capability. */
export function startOrder(plugins: readonly string[], resolution: Resolution): string[] {
  const needed = neededBy(plugins, resolution);
  const waiting = new Set([...plugins].sort());
  const order: string[] = [];
  while (waiting.size > 0) {
    const next = [...waiting].find((plugin) => needed.get(plugin)?.every(([provider]) => !waiting.has(provider)));
    if (next === undefined) {
      throw new TypeError("These plugins need each other in a circle, which resolve() refuses.");
    }
    waiting.delete(next);
    order.push(next);
  }
  return order;
}

/** One circle for each group of plugins that reach each other. `plugins` have to be sorted, and so are the circles. */
export function findCircles(plugins: readonly string[], resolution: Resolution): Circle[] {
  const needed = neededBy(plugins, resolution);
  const circles: Circle[] = [];
  const reported = new Set<string>();
  for (const plugin of plugins) {
    const circle = reported.has(plugin) ? undefined : shortestCircle(plugin, needed);
    if (circle !== undefined) {
      circles.push(circle);
      for (const other of reachedFrom(plugin, needed)) {
        if (reachedFrom(other, needed).has(plugin)) {
          reported.add(other);
        }
      }
    }
  }
  return circles;
}

function neededBy(plugins: readonly string[], { capabilities, needs }: Resolution): Needed {
  const providers = new Map(capabilities.map(({ name, provider }) => [name, provider]));
  const needed = new Map(plugins.map((plugin) => [plugin, new Map<string, string>()]));
  for (const { capability, plugin } of needs) {
    const provider = providers.get(capability);
    const own = needed.get(plugin);
    if (provider !== undefined && provider !== plugin && own?.has(provider) === false) {
      own.set(provider, capability);
    }
  }
  return new Map([...needed].map(([plugin, own]) => [plugin, [...own].sort(([a], [b]) => (a < b ? -1 : 1))]));
}

/**
 * The shortest way from `first` back to it. It looks at all ways of one length before the longer ones, those with the
 * earlier names first, so the first way that it finds is the one that rule 4 names.
 */
function shortestCircle(first: string, needed: Needed): Circle | undefined {
  const seen = new Set<string>();
  const ways: { end: string; steps: Circle }[] = [{ end: first, steps: [] }];
  for (const { end, steps } of ways) {
    for (const [provider, capability] of needed.get(end) ?? []) {
      const longer = [...steps, { plugin: end, capability }];
      if (provider === first) {
        return longer;
      }
      if (!seen.has(provider)) {
        seen.add(provider);
        ways.push({ end: provider, steps: longer });
      }
    }
  }
  return undefined;
}

function reachedFrom(plugin: string, needed: Needed): Set<string> {
  const reached = new Set([plugin]);
  // A set also gives what is added while it is read.
  for (const name of reached) {
    for (const [provider] of needed.get(name) ?? []) {
      reached.add(provider);
    }
  }
  return reached;
}
