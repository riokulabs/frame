// A job whose service asks a server that is not there: what its developer reads.
// It runs once: what it shows does not depend on the server.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addMember } from "@unpublished/control-plane";
import { ana, started } from "../support/app-with-rest.ts";
import { freePort } from "../support/started-app.ts";

const files = {
  "access/roles.ts": `import { allow, defineRole } from "@unpublished/sdk";
    export const lead = defineRole("lead", { grants: [allow("ticket.send"), allow("ticket.lose")] });`,
  "services/mail.ts": `import { service } from "@unpublished/sdk";
export const mail = service("mail", () => ({
  send: (to: string) => fetch("http://127.0.0.1:" + process.env.MAIL_PORT + "/" + to),
}));`,
  "jobs/send.ts": `import { job, route } from "@unpublished/sdk";
import { mail } from "../services/mail.ts";
export const send = job("ticket.send", { tries: 2, async run({ use }) {
  await use(mail).send("kim@example.com");
} });
export const all = route("POST /send", { writes: [], action: "ticket.send", handle: async ({ later }) => later(send, {}) });
export const lost = job("ticket.lost", { tries: 1, run: () => { throw "no error, so it has no line"; } });
export const losing = route("POST /lose", { writes: [], action: "ticket.lose", handle: async ({ later }) => later(lost, {}) });`,
};

test("(S) a job that reached no server says so, names the line that asked, and no address", async (t) => {
  const port = String(await freePort());
  const { send, said, database, workspace, output } = await started(t, undefined, { MAIL_PORT: port }, files);
  await addMember(database, workspace, { user: ana, roles: ["lead"], known: ["lead"] });
  assert.equal((await send("POST", "/send", { as: ana })).status, 204);
  await said("nobody tries it again", "stderr");
  const told = [...output.stderr.matchAll(/^(\w+) job\.failed\n {2}(.*)\n {2}Where: (.*)\n {2}Fix: (.*)$/gmu)];
  const [message, fix] = [
    "did not succeed in try N: job.failed. A server that it asked was not reached: nobody listens at its port.",
    "see whether that server runs and has this address. Look at these places too.",
  ];
  const where = "services/mail.ts:3:25, jobs/send.ts:4:19";
  assert.deepEqual(
    told.map(([, level, said = "", ...more]) => [
      level,
      said.replace(/^The job ticket\.send \([\da-f-]{36}\) /u, "").replace(/try \d/u, "try N"),
      ...more,
    ]),
    [
      ["warning", `${message} It is tried again later.`, where, fix],
      ["error", `${message} It has failed, and nobody tries it again.`, where, fix],
    ],
  );
  assert.ok(!output.stderr.includes("kim@example.com") && !output.stderr.includes(port));

  assert.equal((await send("POST", "/lose", { as: ana })).status, 204);
  await said("The job ticket.lost", "stderr");
  assert.match(
    output.stderr,
    /The job ticket\.lost .*\n {2}Fix: .*\. No line of the app is known for this error, so look at the code of the job ticket\.lost\.\n/u,
  );
});
