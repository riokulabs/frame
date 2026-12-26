import { id, route } from "@unpublished/sdk";

/** What the page of a project shows. */
export const summary = route("GET /projects/:project/summary", {
  roles: ["accountant"],
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project);
    const open = { project: project.id, status: "open" } as const;
    return {
      name: project.name,
      minutes: await data.time.sum("minutes", { project: project.id }),
      unpaid: await data.invoice.count(open),
      // One amount for each currency.
      total: await data.invoice.sum("total", open),
    };
  },
});
