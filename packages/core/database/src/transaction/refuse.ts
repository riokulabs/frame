// How a statement is refused before it reaches the server (RFC 16 rules 52 to 65).
export function refuse(problem: string): never {
  throw new TypeError(`${problem}. It was not sent to the database.`);
}
