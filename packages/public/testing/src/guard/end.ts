// Waits for a process of `start.ts`, and hears why it ended.
import { once } from "node:events";
import type { startGuarded } from "./start.ts";

const mostOutput = 64 * 1024;

/** The process also ends when this one does. */
export async function endOf({ child, outsideCalls }: ReturnType<typeof startGuarded>) {
  const end = () => child.kill("SIGKILL");
  process.once("exit", end);
  let errors = "";
  child.stdout?.resume();
  child.stderr?.setEncoding("utf8").on("data", (text: string) => {
    errors = (errors + text).slice(-mostOutput);
  });
  const closed = once(child, "close");
  const outside = await outsideCalls;
  const [code] = await closed;
  process.off("exit", end);
  return { outside, code: Number(code ?? 1), errors };
}

/** Such as "SyntaxError: ...". What stands around it has paths and a stack. */
export const errorIn = (text: string) => /^(?:\w*Error\b.*|Uncaught .*)$/m.exec(text)?.[0] ?? "";
