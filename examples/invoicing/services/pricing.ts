import { Money, service } from "@unpublished/sdk";

const perMinute = { amount: "1.50", currency: "EUR" };

/** What our work costs. Routes use it, and nobody writes a price anywhere else. */
export const pricing = service("pricing", ({ data }) => ({
  /** For all times of a project that the caller may see. */
  async totalFor(project: string) {
    return Money.from(perMinute).times(await data.time.sum("minutes", { project }));
  },
}));
