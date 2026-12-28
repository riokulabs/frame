// So many people ask one app without a pause, and what each answer costs it.
import { join } from "node:path";
import { type Heard, type Kind, names, type Order } from "../processes/callers.ts";
import { nodeImage, repository } from "./app.ts";
import type { Container, ContainerWanted, TrialContainers } from "./containers.ts";
import { Lines, type Place } from "./measuring.ts";
import { publicHost, serverPort } from "./servers.ts";

/** The first answers after a start are slower, because Node.js has not seen the code yet. By their number, so that no app gets more. */
const answersBefore = 10_000;
const secondsAtOnce = 2;

/** Starts whatever a trial measures, and waits until it says that it runs. `name` is for the error. */
export async function startServer(
  containers: TrialContainers,
  name: string,
  wanted: Omit<ContainerWanted, "image" | "onLine">,
): Promise<Container> {
  const lines = new Lines();
  const container = containers.start({ ...wanted, image: nodeImage, onLine: lines.add });
  const ended = container.ended.then(({ code, output, errors }) => {
    throw new Error(`${name} ended with ${code}:\n${output}\n${errors}`);
  });
  ended.catch(() => {}); // It is stopped after its turn.
  while (!(await Promise.race([lines.next(), ended])).includes('"event":"app.running"')) {
    // It says something else first.
  }
  return container;
}

export interface Load {
  readonly callers: Container;
  readonly ask: (order: Omit<Order, "address">) => Promise<Heard>;
}
export interface LoadOptions {
  readonly containers: TrialContainers;
  readonly name: string;
  readonly place: Place;
  readonly app: Container;
  readonly token: string;
  readonly people: number;
}
export async function startLoad({ containers, name, place, app, token, people }: LoadOptions): Promise<Load> {
  const lines = new Lines();
  const callers = containers.start({
    ...place,
    name,
    image: nodeImage,
    memory: "4g",
    folder: repository,
    command: ["node", join(import.meta.dirname, "../processes/callers.ts")],
    volumes: [`${repository}:${repository}:ro`],
    environment: {
      [names.token]: token,
      [names.host]: publicHost,
      [names.port]: String(serverPort),
      [names.people]: String(people),
    },
    onLine: lines.add,
  });
  const over = callers.ended.then(({ code, errors }) => {
    throw new Error(`The callers ended with ${code}: ${errors}`);
  });
  over.catch(() => {}); // They are stopped after their turn.
  const ask: Load["ask"] = async (order) => {
    callers.write(JSON.stringify({ ...order, address: app.address }));
    return JSON.parse(await Promise.race([lines.next(), over]));
  };
  await ask({ seconds: 1 }); // Each person gets a tent of their own.
  return { callers, ask };
}

export interface KindMeasured extends Heard {
  /** Before it counted. */
  readonly warm: number;
  /** Of the first of `watched`, in microseconds for one answer. */
  readonly processorTime: number;
  /** How many processors each of `watched` kept busy. */
  readonly work: readonly number[];
}
/** `what` is for the error. */
export async function measureKind(
  containers: TrialContainers,
  { ask }: Load,
  { kind, seconds, watched, what }: { kind: Kind; seconds: number; watched: readonly Container[]; what: string },
): Promise<KindMeasured> {
  let warm = 0;
  while (warm < answersBefore) {
    const { count, refused } = await ask({ kind, seconds: secondsAtOnce });
    refuseIfAny(what, refused);
    warm += count;
  }
  const workNow = () => Promise.all(watched.map((one) => containers.secondsOfWork(one)));
  const [before, begun] = [await workNow(), performance.now()];
  const heard = await ask({ kind, seconds });
  const [after, took] = [await workNow(), (performance.now() - begun) / 1000];
  refuseIfAny(what, heard.refused);
  const spent = after.map((one, index) => one - (before[index] ?? 0));
  const processorTime = ((spent[0] ?? 0) * 1_000_000) / heard.count;
  return { ...heard, warm, processorTime, work: spent.map((one) => one / took) };
}

/** A refusal is quicker than the work, so a round with one says nothing. */
function refuseIfAny(what: string, refused: Heard["refused"]): void {
  if (Object.keys(refused).length > 0) {
    throw new Error(`${what}: this round does not count. Refused: ${JSON.stringify(refused)}.`);
  }
}
