import { Money, service } from "@unpublished/sdk";

const perHour = { amount: "90", currency: "EUR" };
/** Half a cent goes up. */
const rounds = { total: { digits: 2, rule: "half away from zero" } } as const;

/** What our work costs. Routes use it, and nobody writes a price anywhere else. */
export const pricing = service("pricing", { rounds }, ({ data, divide }) => ({
  /** For all times of a project that the caller may see. */
  async totalFor(project: string) {
    const minutes = await data.time.sum("minutes", { project });
    return divide(Money.from(perHour).times(minutes), 60, "total");
  },
}));
