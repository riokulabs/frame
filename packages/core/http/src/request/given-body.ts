// The body of a Request, read as that of a connection is: only when somebody asks for it, and never faster.
import { Readable } from "node:stream";
import type { BodySource } from "./body.ts";

export function givenBody({ body }: Request, headers: BodySource["headers"]): BodySource {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const stream = new Readable({
    async read() {
      try {
        reader ??= body?.getReader();
        const { value } = (await reader?.read()) ?? {};
        this.push(value ?? null);
      } catch {
        this.destroy(); // Whoever reads sees that the body ended too early.
      }
    },
    destroy(error, done) {
      reader?.cancel().catch(() => {});
      done(error);
    },
  });
  stream.on("error", () => {}); // Such as a piece that is no bytes. Whoever reads sees it in the same way.
  return Object.assign(stream, { headers });
}
