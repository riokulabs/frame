import { defineAction, definePlugin, id, text } from "@unpublished/contracts";

const leave = defineAction("reminder.note.leave", {
  summary: "Leave a note about a ticket that waits too long",
  input: { ticket: id("ticket"), text: text({ required: true }) },
  output: {},
  writes: ["reminder.note", "ticket.priority"],
  runsAs: "reminder.system",
  risk: "low",
  run() {
    throw new Error("This page leaves out the work.");
  },
});

// biome-ignore lint/style/noDefaultExport: this is how a plugin is given to the framework.
export default definePlugin({ key: "reminder", actions: [leave] });
