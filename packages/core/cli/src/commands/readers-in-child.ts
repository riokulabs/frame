// The process that `migrate plan` and `migrate finish` start for a migration with code, because who may read a field stands in the code of
// the app.
import { asProblem, failed, shown } from "../answer.ts";
import { answerWith } from "../in-child.ts";

const [, , , workedOut = "[]"] = process.argv;
await answerWith(
  (prepared) => {
    if (!prepared.ok) {
      return failed(prepared.problems, { warnings: [] });
    }
    const warnings = prepared.value.warnings.filter(({ code }) => code === "access.wider_field");
    return { ok: true, result: { warnings: warnings.map(asProblem).map(shown) }, problems: [] };
  },
  { workedOut: JSON.parse(workedOut) },
);
