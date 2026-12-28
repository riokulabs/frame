// What the rest of this package may use from here (RFC 38 rule 5, RFC 81 rules 8 to 13).

export { checkGuess, type Guess, type Guesses, guessesOn, isAnswer, isSamePrincipal, WrongGuess } from "./guess.ts";
export {
  type ByToken,
  type MemberWithRoles,
  memberOf,
  membersOf,
  principalFrom,
  principalsOf,
  principalsOfEach,
  rolesWith,
} from "./principals.ts";
