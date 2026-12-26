import { allow, defineRole } from "@unpublished/sdk";

/** Runs the shop, and sees everything. */
export const clerk = defineRole("clerk", {
  grants: [
    allow("tent.read"),
    allow("tent.create"),
    allow("booking.read"),
    allow("booking.create"),
    allow("booking.update"),
    allow("booking.finish"),
    allow("booking.cancel"),
    allow("stock.read"),
    allow("stock.create"),
    allow("stock.update"),
    allow("loan.read"),
    allow("loan.create"),
    allow("loan.delete"),
  ],
});

/** Books for themselves, and sees no booking of anybody else. */
export const customer = defineRole("customer", {
  grants: [
    allow("tent.read"),
    allow("booking.create"),
    allow(["booking.read", "booking.cancel"], {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
