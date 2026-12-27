import { readFile } from "node:fs/promises";
import { html, id, reply, route } from "@unpublished/sdk";

/** A page with the invoices of a project. It shows what somebody else changes, without being loaded again. */
export const page = route("GET /projects/:project/page", {
  roles: ["accountant"],
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project);
    const text = html`<!doctype html>
      <title>${project.name}</title>
      <body data-project="${project.id}">
        <h1>${project.name}</h1>
        <ul></ul>
        <script type="module" src="/pages/project.js"></script>
      </body>`;
    // Only the scripts of this app may run, and they may ask only this app.
    const rules = ["default-src 'none'", "script-src 'self'", "connect-src 'self'"];
    // The rest is in no `default-src`. The last one keeps another site from showing this page inside its own.
    rules.push("base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'");
    return reply(text, { headers: { "content-security-policy": rules.join("; ") } });
  },
});

/** It holds nothing of a customer, so everybody may have it. */
export const script = route("GET /pages/project.js", {
  from: "anyone",
  limit: "120 per minute",
  async handle() {
    const text = await readFile(new URL("../pages/project.js", import.meta.url), "utf8");
    return reply(text, { headers: { "content-type": "text/javascript; charset=utf-8" } });
  },
});

/** Says which invoice of the project has changed, and never what stands in it. The page reads that itself, with its own rights. */
export const live = route("GET /projects/:project/invoices/live", {
  roles: ["accountant"],
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project); // Another company's project is 404, and no silent stream.
    return data.invoice.changes({ where: { project: project.id } });
  },
});
