// The example of RFC 22 as it is written there, without its comments.
import { allow, defineAttribute, defineRestriction, defineRole, except, related } from "@unpublished/contracts";

export const teams = defineAttribute("teams", {
  from: "team",
  where: ({ record, principal }) => related(record, "seat.team").some((seat) => seat.member.eq(principal.member)),
});

export const agent = defineRole("agent", {
  grants: [
    allow("ticket.read", {
      where: ({ record, principal }) => record.team.in(principal.teams),
      fields: except("billingNotes"),
    }),
    allow("ticket.update", {
      where: ({ record, principal }) => record.team.in(principal.teams),
      fields: except("billingNotes"),
    }),
    allow("message.read", { where: ({ record }) => record.ticket.isReadable() }),
  ],
});

export const leadsOnly = defineRestriction("ticket.read", {
  must: ({ record, principal }) => record.confidential.eq(false).or(record.lead.eq(principal.member)),
  message: "Only the lead of a confidential ticket can see it",
});
