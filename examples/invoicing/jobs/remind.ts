import { every, id, job } from "@unpublished/sdk";
import { letters } from "../services/letters.ts";

const input = { invoice: id("invoice", { required: true }) };

/** Asks for the money once more, unless somebody has paid since the morning. */
export const sendReminder = job("invoice.sendReminder", {
  input,
  runsAs: "letters",
  async run({ input: { invoice }, data, use, job }) {
    const { status } = await data.invoice.get(invoice, { select: ["status"] });
    if (status === "open") {
      await use(letters).send({ key: job.id, invoice, opening: "Please pay" });
    }
  },
});

/**
 * The invoice remembers its reminder, and that is saved together with the job of the letter. So each has one, whatever crashes.
 * A job that writes calls no other server, so the letter is a job of its own.
 */
export const remind = job("invoice.remind", {
  input,
  runsAs: "letters",
  writes: ["invoice.remindedAt"],
  async run({ input: { invoice }, data, later, now }) {
    const { status, remindedAt } = await data.invoice.get(invoice, { select: ["status", "remindedAt"], lock: true });
    if (status === "open" && !remindedAt) {
      await data.invoice.update(invoice, { remindedAt: now });
      later(sendReminder, { invoice });
    }
  },
});

/** Each morning, in each company, once with any number of servers. It only looks, so it can start up to 10,000 jobs. */
export const remindOfLate = every("day at 08:00", "invoice.remindOfLate", {
  runsAs: "letters",
  async run({ data, later }) {
    const isLate = {
      and: [
        { field: "status", op: "eq", value: "open" },
        { field: "due", op: "lte", value: { today: -7 } },
        { field: "remindedAt", op: "isEmpty" },
      ],
    };
    for await (const { id } of data.invoice.each({ where: isLate })) {
      later(remind, { invoice: id });
    }
  },
});
