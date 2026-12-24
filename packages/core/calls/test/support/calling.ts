// Makes one call in a process of its own, whose variables of the environment a test sets.
import { CallError } from "@unpublished/contracts";
import { guard } from "./guard.ts";

const [, , address = ""] = process.argv;
try {
  const { status } = await guard().call(address, { path: "/marked" });
  console.log(status);
} catch (error) {
  console.log(error instanceof CallError ? error.message : "another error");
}
