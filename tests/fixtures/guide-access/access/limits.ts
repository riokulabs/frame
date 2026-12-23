import { defineRestriction } from "@unpublished/contracts";

export const keepUrgent = defineRestriction("ticket.delete", {
  must: ({ record }) => record.priority.ne("high"),
  message: "A ticket with a high priority cannot be deleted.",
});
