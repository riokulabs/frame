// While a test runs, code reaches nothing but its database (RFC 33 rules 17 to 20).
export { closeNetwork, type OutsideCall } from "./network.ts";
export { startGuarded } from "./start.ts";
