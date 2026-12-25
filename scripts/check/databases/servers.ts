// The two servers for test:db. Each stands in a container of its own, with a free name and port, so that two runs on
// one computer do not meet.
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { call } from "../containers/containers.ts";

export type Engine = "postgres" | "mariadb";

export interface Kind {
  engine: Engine;
  image: string;
  port: number;
  user: string;
  /** The variable that gives the image the password of `user`. */
  passwordName: string;
  /** The image starts as this account of its own, so it needs no rights of the administrator. */
  account: string;
  environment: string[];
  command: string[];
  /** Asks the server, over the network, for its version and whether it has a certificate. */
  question: string[];
  answer: RegExp;
  /** What the container has to run for these statements, one after the other over one connection. */
  sql: (statements: readonly string[], database?: string) => string[];
  /** Removes the database, also while a program is still connected to it. */
  drop: (database: string) => string;
}

const tls = { certificate: "/data/certificate.pem", key: "/data/key.pem" };

// The tests need no data that outlives the server, so nothing waits for a disk.
export const kinds: readonly Kind[] = [
  {
    engine: "postgres",
    // 16.15
    image: "docker.io/library/postgres@sha256:f9a7b9ebf6f56201f949db745e47bc423c0f0f8294bafe991cc10bf74b029657",
    port: 5432,
    user: "postgres",
    passwordName: "POSTGRES_PASSWORD",
    account: "postgres",
    environment: ["PGDATA=/data/files"],
    command: [
      "postgres",
      ...["-c", "ssl=on"],
      ...["-c", `ssl_cert_file=${tls.certificate}`],
      ...["-c", `ssl_key_file=${tls.key}`],
      ...["-c", "fsync=off"],
    ],
    question: [
      ...["psql", "--host=127.0.0.1", "--username=postgres", "--no-align", "--tuples-only"],
      "--command=SELECT current_setting('server_version') || ' ssl ' || current_setting('ssl')",
    ],
    answer: /^16\..* ssl on$/u,
    sql: (statements, database = "postgres") => [
      ...["psql", "--host=127.0.0.1", "--username=postgres", "--no-align", "--tuples-only", "--set=ON_ERROR_STOP=1"],
      ...[`--dbname=${database}`, ...statements.map((statement) => `--command=${statement}`)],
    ],
    drop: (database) => `DROP DATABASE ${database} WITH (FORCE)`,
  },
  {
    engine: "mariadb",
    // 11.8.10
    image: "docker.io/library/mariadb@sha256:2b25eed044d8a905fc485627cd479a424b44561ae5f5a39b63cc3e89edbb20d8",
    port: 3306,
    user: "root",
    passwordName: "MARIADB_ROOT_PASSWORD",
    account: "mysql",
    environment: [],
    command: [
      "mariadbd",
      "--datadir=/data/files",
      `--ssl-cert=${tls.certificate}`,
      `--ssl-key=${tls.key}`,
      "--innodb-flush-log-at-trx-commit=0",
    ],
    question: [
      ...["sh", "-c"],
      'mariadb --host=127.0.0.1 --user=root --password="$MARIADB_ROOT_PASSWORD" --skip-ssl --skip-column-names ' +
        "--execute=\"SELECT CONCAT(VERSION(), ' ssl ', @@have_ssl)\"",
    ],
    answer: /^11\.8\..*-MariaDB.* ssl YES$/u,
    sql: (statements, database = "") => [
      ...["sh", "-c"],
      'exec mariadb --host=127.0.0.1 --user=root --password="$MARIADB_ROOT_PASSWORD" --skip-ssl --skip-column-names ' +
        '--delimiter=// --database="$1" --execute="$2"',
      ...["sh", database, statements.join("//")],
    ],
    // It waits for open transactions, so their connections end first. One that is gone by then (1094) is fine.
    drop: (database) => `BEGIN NOT ATOMIC
      DECLARE CONTINUE HANDLER FOR 1094 BEGIN END;
      SET lock_wait_timeout = 10;
      FOR open IN (SELECT id FROM information_schema.processlist WHERE db = '${database}') DO
        EXECUTE IMMEDIATE CONCAT('KILL ', open.id);
      END FOR;
      DROP DATABASE ${database};
    END`,
  },
];

/** `ca` is the certificate of the server, which signs itself. A test file gets this and its `database` as JSON. */
export interface Server {
  engine: Engine;
  host: string;
  port: number;
  user: string;
  password: string;
  ca: string;
}

export interface Started {
  kind: Kind;
  name: string;
  /** Ends with the container. */
  over: Promise<unknown>;
  result: Server | { problem: string; output: string };
}

const makeCertificate =
  "openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost " +
  `-addext subjectAltName=DNS:localhost,IP:127.0.0.1 -keyout ${tls.key} -out ${tls.certificate} 2>/dev/null`;

const serverOptions = (name: string, kind: Kind) => [
  "run",
  "--rm",
  ...["--name", name],
  // Ends the container when this program was killed and cannot do it.
  ...["--timeout", "900"],
  ...["--pull", "never"],
  ...["--cpus", "2"],
  ...["--memory", "2g"],
  ...["--memory-swap", "2g"],
  ...["--pids-limit", "512"],
  "--http-proxy=false",
  ...["--cap-drop", "all"],
  ...["--security-opt", "no-new-privileges"],
  ...["--user", kind.account],
  ...["--tmpfs", "/data:rw,mode=1777,size=1g"],
  // Any free port, and only for this computer.
  ...["--publish", `127.0.0.1::${kind.port}`],
  // Without a value, podman takes it from its own environment, so the password is in no list of processes.
  ...["--env", kind.passwordName],
  ...kind.environment.flatMap((entry) => ["--env", entry]),
  ...["--entrypoint", "sh"],
  kind.image,
  ...["-c", `${makeCertificate} && exec docker-entrypoint.sh "$@"`, "database-test"],
  ...kind.command,
];

/**
 * podman chooses a free port, and takes it only a moment later. Another program can be faster. Only the programs that podman
 * uses for this count: a server says such a thing too, of a port in its container.
 */
const portTaken = /\b(?:rootlessport|pasta)\b.*address already in use/i;
const mostStarts = 3;

/** Within `seconds`, also if it takes a second container because the port of the first one was just taken. */
export async function start(
  program: string,
  kind: Kind,
  seconds: number,
  report: (line: string) => void,
): Promise<Started> {
  const end = performance.now() + seconds * 1000;
  for (let count = 1; ; count += 1) {
    const started = await startOnce(program, kind, { seconds, end });
    const { result } = started;
    // Any other reason is one that somebody has to see.
    if (!("problem" in result) || !portTaken.test(result.output) || count === mostStarts || performance.now() >= end) {
      return started;
    }
    report(`again  ${kind.engine}: another program has just taken its port`);
    await stop(program, started);
  }
}

/** Waits until the server answers over the network. The image starts another one first, which does not. */
async function startOnce(
  program: string,
  kind: Kind,
  { seconds, end }: { readonly seconds: number; readonly end: number },
): Promise<Started> {
  const { engine } = kind;
  const name = `database-test-${randomUUID()}`;
  const password = randomBytes(16).toString("hex");
  let ended: string | undefined;
  const over = call(program, serverOptions(name, kind), {
    env: { ...process.env, [kind.passwordName]: password },
  }).then(({ output }) => {
    ended = output;
  });
  const failed = (problem: string, output: string) => ({ kind, name, over, result: { problem, output } });
  let last = "";
  while (ended === undefined && performance.now() < end) {
    const { code, output } = await call(program, ["exec", name, ...kind.question]);
    if (code === 0) {
      if (!kind.answer.test(output.trim())) {
        return failed(`answers "${output.trim()}", which is not ${kind.answer}`, "");
      }
      const port = await call(program, ["port", name, `${kind.port}/tcp`]);
      const { output: ca } = await call(program, ["exec", name, "cat", tls.certificate]);
      const server = { engine, host: "127.0.0.1", port: Number(port.output.trim().split(":").at(-1)) };
      return { kind, name, over, result: { ...server, user: kind.user, password, ca } };
    }
    last = output;
    await sleep(200);
  }
  return ended === undefined
    ? failed(`did not answer within ${seconds} seconds`, last)
    : failed("ended before it answered", ended);
}

export type Running = Omit<Started, "result"> & { result: Server };

async function tell(program: string, { kind, name }: Running, statement: string): Promise<string | undefined> {
  const { code, output } = await call(program, ["exec", name, ...kind.sql([statement])], { timeout: 30_000 });
  return code === 0 ? undefined : output || "The server did not answer within 30 seconds.";
}

/** An empty database. Its name needs no quotes: it is made here, and has nothing of the test file. */
export async function makeDatabase(program: string, running: Running): Promise<{ name: string; problem?: string }> {
  const name = `test_${randomBytes(8).toString("hex")}`;
  const problem = await tell(program, running, `CREATE DATABASE ${name}`);
  return problem === undefined ? { name } : { name, problem };
}

/** Gives the reason when it is left. */
export const removeDatabase = (program: string, running: Running, name: string): Promise<string | undefined> =>
  tell(program, running, running.kind.drop(name));

/** False when the container is still there. By its name: others on this computer are none of our business. */
export async function stop(program: string, { name, over }: Started): Promise<boolean> {
  await call(program, ["rm", "--force", "--ignore", "--volumes", "--time", "0", name]);
  await over;
  return (await call(program, ["container", "exists", name])).code === 1;
}
