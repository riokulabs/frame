// For whom a command acts: what `--as` names (RFC 26 rules 36 to 38).
import type { Asker } from "@unpublished/contracts";
import type { Mode } from "@unpublished/kernel";
import { checkValue } from "@unpublished/schema";
import type { CliProblem } from "./answer.ts";
import { program } from "./program.ts";

/** Until the command line can sign somebody in. `what` is what they want to do. */
export const signInRequired = ({ because = "environment" }: Mode, what: string): CliProblem => ({
  code: "cli.sign_in_required",
  where: [`settings["core"]["${because}"]`],
  message: `This database counts as production. There, only somebody who is signed in may ${what}, and the command line cannot sign anybody in yet.`,
  fix: "use a database for development. Its host, port and name, and APP__CORE__ENVIRONMENT=development, have to stand in one place, such as the file .env of the app.",
});

type ActsFor =
  | { readonly ok: true; readonly asker: Extract<Asker, { kind: "member" }> }
  | { readonly ok: false; readonly problem: CliProblem };

/**
 * It asks no database: an ID that no active member of the workspace has gets no rights, so each action answers
 * `access.denied`, whatever the reason is. Give the request the cause `command`.
 */
export function actsFor(as: string, mode: Mode): ActsFor {
  // First, so that the answer says nothing about who is there.
  if (mode.mode !== "development") {
    return { ok: false, problem: signInRequired(mode, "act for a member") };
  }
  const [, member] = /^member:(.*)$/su.exec(as) ?? [];
  if (member !== undefined && checkValue({ type: "id" }, member).ok) {
    return { ok: true, asker: { kind: "member", member } };
  }
  const isService = as.startsWith("service:");
  const message = isService
    ? "names a service, and services do not exist yet."
    : "is not in the form that this option takes.";
  return {
    ok: false,
    problem: {
      ...{ code: "cli.invalid_value", where: ["command line: --as"], message: `"--as" ${message}` },
      fix: `write "--as=member:" and the ID of a member, as "${program} member add" prints it.`,
    },
  };
}
