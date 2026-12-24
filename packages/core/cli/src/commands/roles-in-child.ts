// The process that `member add` starts, because the names of the roles stand in the code of the app.
import { failed } from "../answer.ts";
import { answerWith } from "../in-child.ts";

await answerWith((prepared) =>
  prepared.ok
    ? { ok: true, result: { roles: [...prepared.value.roles] }, problems: [] }
    : failed(prepared.problems, { roles: [] }),
);
