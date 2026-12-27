// The same server at another port, for a run that a test kills: all its connections break at once, and it gets no new one.
import { once } from "node:events";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import type { TestContext } from "node:test";
import type { DatabaseOptions } from "../../src/connect/connect.ts";

/** What changes a table, fills one of the framework or ends a step in the journal. The table that each run only tries out does not count. */
const changes =
  /(?:CREATE|ALTER|DROP) (?:UNIQUE )?(?:TABLE|INDEX)[^\0]*|UPDATE sys_migration SET|UPDATE .sys_member. SET[^\0]*/;
/** Its text holds statements for tables. Each run looks for it after its migrations, as it does for the rights. */
const isProcedure = /CREATE OR REPLACE PROCEDURE/;
const isTried = /sys_try_|sys_migration["`]|sys_migration_lease["`]|sys_process["`]/;

interface Mortal {
  readonly options: DatabaseOptions;
  /** The changes that reached the server, in their order. */
  readonly heard: string[];
  /** How often the run asked whether the server still works on a change. */
  readonly asked: () => number;
  readonly kill: () => void;
}
interface Death {
  /** The first change that has this text. */
  readonly at: string;
  /** Before the server hears it, or when the server has done it and only the run does not know it. */
  readonly when: "before" | "after";
}

export async function mortal(
  t: TestContext,
  options: DatabaseOptions,
  death?: Death,
  onHeard?: (text: string) => void,
) {
  // The driver of MariaDB sends the text first, waits for an answer, and then lets the server do it.
  const answersBefore = options.engine === "mariadb" ? 1 : 0;
  const open = new Set<Socket>();
  const heard: string[] = [];
  let asked = 0;
  const kill = () => {
    proxy.close();
    for (const socket of open) {
      socket.destroy();
    }
  };
  const proxy = createServer((client) => {
    const server = connect(Number(options.port), options.host);
    let left: number | undefined;
    open.add(client).add(server);
    client.on("error", () => {}).on("close", () => server.destroy());
    server.on("error", () => {}).on("close", () => client.destroy());
    client.on("data", (data) => {
      const said = data.toString("latin1");
      asked += /pg_stat_activity|information_schema\.processlist/.test(said) ? 1 : 0;
      const [text] = isProcedure.test(said) ? [] : (changes.exec(said) ?? []);
      if (text !== undefined && !isTried.test(text)) {
        const isEnd = death !== undefined && text.includes(death.at);
        if (isEnd && death.when === "before") {
          kill();
          return;
        }
        left = isEnd ? answersBefore : undefined;
        heard.push(text);
        onHeard?.(text);
      }
      server.write(data);
    });
    server.on("data", (data) => {
      if (left === 0) {
        kill();
      } else {
        left = left === undefined ? undefined : left - 1;
        client.write(data);
      }
    });
  });
  t.after(kill);
  await once(proxy.listen(0, "127.0.0.1"), "listening");
  const { port } = proxy.address() as AddressInfo;
  return { options: { ...options, host: "127.0.0.1", port }, heard, asked: () => asked, kill } satisfies Mortal;
}
