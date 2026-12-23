import { defineAction, target, text } from "@unpublished/contracts";

export const escalate = defineAction("ticket.escalate", {
  summary: "Give a ticket a high priority, and say why",
  input: { ticket: target("ticket"), reason: text({ required: true }) },
  output: {},
  writes: ["ticket.priority"],
  risk: "low",
  run() {
    throw new Error("This action cannot take a ticket yet.");
  },
});
