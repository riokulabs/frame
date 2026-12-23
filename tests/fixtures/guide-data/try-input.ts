import { inWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname, {}, { outside: false });
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}

const { actions } = prepared.value;
const ticket = "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e44";
for (const input of [
  { ticket, reason: "The shop is closed." },
  { ticket: "42", reson: "The shop is closed." },
]) {
  const checked = actions.checkInput("ticket.escalate", input);
  if (checked.ok) {
    console.log("The input fits.");
  } else if (checked.code === "input.invalid") {
    console.log(checked.code);
    for (const { field, message } of checked.faults) {
      console.log(`${field}: ${message}`);
    }
  }
}
process.exit(0);
