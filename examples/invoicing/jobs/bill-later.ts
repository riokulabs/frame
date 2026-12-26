import { date, id, job } from "@unpublished/sdk";
import { pricing } from "../services/pricing.ts";

/**
 * Writes a draft for all the work that is there by then. The draft and the end of the job are saved together, so nobody is
 * billed twice, also if the server dies in the middle. For that it says what it `writes`, and calls no other server.
 */
export const billLater = job("invoice.billLater", {
  input: { project: id("project", { required: true }), due: date({ required: true }) },
  writes: ["invoice"],
  async run({ input: { project, due }, data, use }) {
    await data.invoice.create({ project, due, total: await use(pricing).totalFor(project) });
  },
});
