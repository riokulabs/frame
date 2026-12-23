import { decide } from "@unpublished/access";
import { inWords, warningInWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname, {}, { outside: false });
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}
const { model, ruleOf, warnings } = prepared.value;
process.stderr.write(warnings.map(warningInWords).join(""));

const ana = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e01", roles: ["agent"] };
const tom = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e02", roles: ["customer"] };
const eva = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e03", roles: ["customer"] };

const fields = model.collections.find(({ name }) => name === "ticket")?.fields ?? [];
const priority = fields.filter(({ name }) => name === "priority");
const ticket = (createdBy: string, level: string) => ({
  value: (field: object) => ("system" in field ? createdBy : level),
  has: () => false,
});
const tickets = { "Tom's ticket": ticket(tom.member, "normal"), "Eva's ticket": ticket(eva.member, "high") };

for (const [name, person] of Object.entries({ Ana: ana, Tom: tom })) {
  const ruleFor = (right: string) => ruleOf([{ kind: "member", ...person }], right);
  const ask = (what: string, right: string, about: typeof fields = []) => {
    const answers = Object.entries(tickets).map(([title, record]) => {
      const question = { rule: ruleFor(right), reading: ruleFor("ticket.read"), record, fields: about };
      const decision = decide({ ...question, after: "no change" });
      return `${title}: ${decision.ok ? "yes" : decision.code}`;
    });
    console.log(`${name}, ${what}. ${answers.join(", ")}`);
  };
  ask("read", "ticket.read");
  ask("read the priority", "ticket.read", priority);
  ask("reopen", "ticket.reopen");
  ask("delete", "ticket.delete");
}
process.exit(0);
