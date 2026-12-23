import type { ResolveOutcome } from "@unpublished/contracts";

/** The outcome without what a problem only explains: its texts and the lists that help to repair it. */
export const whatIsWrong = (outcome: ResolveOutcome) =>
  outcome.ok
    ? outcome
    : {
        ok: false,
        problems: outcome.problems.map(
          ({
            message: _message,
            where: _where,
            fix: _fix,
            providers: _,
            needs: _needs,
            solvedBy: _solvedBy,
            ...rest
          }) => rest,
        ),
      };
