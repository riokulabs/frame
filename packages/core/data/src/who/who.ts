// What the rest of this package may use from here (RFC 38 rule 5, RFC 81 rules 8 to 13).

export { type Guess, type Guesses, guessesOn, isSamePrincipal } from "./guess.ts";
export {
  type AskerSlots,
  heldAsker,
  type MemberWithRoles,
  memberOf,
  membersOf,
  principalFrom,
  principalsOf,
  principalsOfEach,
  rolesWith,
} from "./principals.ts";
