// Runs an app, and runs it again after each saved file. Until the new one is ready, the old one answers (RFC 55).
import { randomBytes } from "node:crypto";
import inspector from "node:inspector";
import { safeText, type WindowEvent } from "@unpublished/contracts";
import { inWords } from "@unpublished/kernel";
import { asProblem, type CliAnswer, type CliProblem, failed } from "../answer.ts";
import { modeIn } from "../mode.ts";
import { program } from "../program.ts";
import { nameOfTarget } from "../target.ts";
import { inWordsOf, type Said, Terminal } from "../window/window.ts";
import { aloneIn } from "./alone.ts";
import { AppProcess, type StopTimes } from "./app-process.ts";
import { AppFiles } from "./files.ts";
import { Pace } from "./pace.ts";
import { type Change, Watch } from "./watch.ts";

/** For the app whose place another one takes. */
const makesPlace: StopTimes = { hurry: 2_000, kill: 10_000 };
/** For one that nobody has asked anything yet. Its code can hang in a loop. */
const wasInVain: StopTimes = { kill: 1_000 };
/** At the end: as long as an app may take, and a little more. */
const atEnd: StopTimes = { kill: 42_000 };

const production: CliProblem = {
  ...{ code: "cli.production_target", where: ["core: environment"] },
  message: "This app runs in production here, or its settings do not say that it is in development.",
  fix: `on your own computer, write APP__CORE__ENVIRONMENT=development in the file ".env" of the app. On a server, run "${program} start".`,
};
const busy: CliProblem = {
  ...{ code: "cli.busy", where: [".run"] },
  message: `"${program} dev" runs in this folder already.`,
  fix: "go on in its window, or stop it there with Ctrl+C.",
};

const newSecret = () => randomBytes(32).toString("base64url");
const clockTime = () => new Date().toTimeString().slice(0, 8);
const mostShown = 5;

/** Ends when somebody stops it, or when the app is not in development any more. */
export async function follow(folder: string, isPersonThere: boolean): Promise<CliAnswer<never>> {
  const read = await modeIn(folder);
  if (read.ok && !read.isDevelopment) {
    return failed([production]);
  }
  const alone = await aloneIn(folder);
  if (alone === undefined) {
    return failed([busy]);
  }
  inspector.close(); // The debugger is for the app, which gets the same port.
  const follower = new Follower(folder, isPersonThere);
  const onSignal = () => follower.stop();
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) {
    process.on(signal, onSignal);
  }
  const why = await follower.run().finally(() => alone.end());
  return why === "production" ? failed([production]) : process.exit(follower.exitCode);
}

class Follower {
  readonly #folder: string;
  readonly #isPersonThere: boolean;
  readonly #terminal = new Terminal();
  readonly #link = { link: newSecret(), cookie: newSecret() };
  readonly #pace = new Pace();
  readonly #watch: Watch;
  readonly #over = new AbortController();
  /** Every process that has not ended yet. */
  readonly #all = new Set<AppProcess>();
  /** The one that answers. */
  #running: AppProcess | undefined;
  /** What was said last of each thing that has started. */
  readonly #shown = new Map<string, string>();
  #hasRun = false;
  /** The name of the database, if somebody is there to read it. */
  #target: string | undefined;
  exitCode = 0;

  constructor(folder: string, isPersonThere: boolean) {
    this.#folder = folder;
    this.#isPersonThere = isPersonThere;
    this.#watch = new Watch(new AppFiles(folder, process.env["APP_SETTINGS_FILE"]), this.#pace);
  }

  async run(): Promise<"stopped" | "production"> {
    let marks = await this.#watch.look();
    let change: Change | undefined;
    let isInDevelopment = true;
    while (!this.#over.signal.aborted) {
      const turn = new AbortController();
      const next = this.#watch.change(marks, this.#over.signal).finally(() => turn.abort());
      isInDevelopment = await this.#round(turn.signal, change);
      if (!isInDevelopment) {
        break;
      }
      change = await next;
      if (change !== undefined) {
        marks = change.now;
        this.#tellOf(change);
      }
    }
    this.#over.abort();
    this.#watch.close();
    await this.#endAll(atEnd);
    await this.#terminal.written();
    return isInDevelopment ? "stopped" : "production";
  }

  /** The second call waits for nobody. */
  stop(): void {
    if (this.#over.signal.aborted) {
      this.#endAll({ kill: 0 });
    }
    this.#over.abort();
  }

  /** False if the app is not in development any more. A change ends it, as long as the old app answers. */
  async #round(turn: AbortSignal, change: Change | undefined): Promise<boolean> {
    const read = await modeIn(this.#folder);
    if (!read.ok) {
      await this.#terminal.write(2, read.problems.map((problem) => inWords(asProblem(problem))).join(""));
      this.#tellWhoAnswers();
      return true;
    }
    if (!read.isDevelopment) {
      return false;
    }
    this.#target = await nameOfTarget(this.#folder, this.#isPersonThere);
    await this.#startNext(read.app, change, turn);
    return true;
  }

  async #startNext(app: string, change: Change | undefined, turn: AbortSignal): Promise<void> {
    const old = this.#running;
    const next = this.#start(app, change);
    const how = await Promise.race([next.ready, aborted(turn)]);
    if (how === undefined) {
      await next.stop(wasInVain);
    } else if (how === "ready") {
      await this.#changeOver(next);
    } else if (how === "needs place" && old !== undefined) {
      // Some plugins have a port or a file that only one process can have.
      this.#running = undefined;
      await this.#unlessOver(Promise.all([next.ended, old.stop(makesPlace)]));
      if (!this.#over.signal.aborted) {
        await this.#startNext(app, change, turn);
      }
    } else {
      this.#tellWhoAnswers();
    }
  }

  async #changeOver(next: AppProcess): Promise<void> {
    const old = this.#running;
    this.#running = undefined;
    await this.#unlessOver(old?.giveWay(makesPlace));
    if (!(await this.#unlessOver(next.listen()))) {
      this.#tellWhoAnswers();
      return;
    }
    this.#running = next;
    this.#hasRun = true;
    // A job of the old app may still save something, and a new one could begin the same work.
    Promise.resolve(old?.ended).then(() => next.work());
    next.ended.then((code) => {
      if (this.#running !== next) {
        return;
      }
      this.#running = undefined;
      if (this.#over.signal.aborted) {
        this.exitCode = code;
      } else {
        this.#tellWhoAnswers(); // It has ended by itself, and said why.
      }
    });
  }

  /** Nothing at once when somebody stops `dev`. Then every process gets its stop. */
  #unlessOver<T>(work: Promise<T> | undefined): Promise<T | undefined> {
    return Promise.race([work, aborted(this.#over.signal)]);
  }

  #start(app: string, change: Change | undefined): AppProcess {
    const { folder, terminal, link } = { folder: this.#folder, terminal: this.#terminal, link: this.#link };
    const next = new AppProcess({
      ...{ folder, terminal, link },
      isBesideAnother: this.#running !== undefined,
      onWait: () => this.#tellWhoAnswers(),
      say: (event): Said | undefined => {
        if (/^(?:start\.|window\.link$|security\.)/u.test(event.event)) {
          return this.#isNew(event) ? inWordsOf(event, app, this.#target) : undefined;
        }
        if (event.event !== "app.running" || change === undefined || !this.#hasRun) {
          return inWordsOf(event, app);
        }
        const seconds = ((performance.now() - change.since) / 1000).toFixed(1);
        return { output: 1, text: `${clockTime()}  ${safeText(app)} is running again, after ${seconds} seconds\n` };
      },
    });
    this.#all.add(next);
    next.ended.then(() => this.#all.delete(next));
    return next;
  }

  /** Whether it differs from the last start, such as the link with another port, or a plugin with another version. */
  #isNew({ event, plugin, values }: WindowEvent): boolean {
    const [name, now] = [`${event} ${plugin ?? values?.["hook"] ?? ""}`, JSON.stringify([values, this.#target])];
    const isNew = this.#shown.get(name) !== now;
    this.#shown.set(name, now);
    return isNew;
  }

  #tellOf({ files, since }: Change): void {
    const more = files.length > mostShown ? [`and ${files.length - mostShown} more`] : [];
    this.#say([...files.slice(0, mostShown).map((file) => safeText(file)), ...more].join(", "));
    for (const file of this.#pace.begins(files, since)) {
      this.#terminal.write(2, slowed(file));
    }
  }

  #tellWhoAnswers(): void {
    if (!this.#over.signal.aborted) {
      const answers = "The app answers as before.";
      this.#say(this.#running === undefined ? "No app runs. The next saved file starts it again." : answers);
    }
  }

  #say(text: string): void {
    this.#terminal.write(2, `${clockTime()}  ${text}\n`);
  }

  async #endAll(times: StopTimes): Promise<void> {
    const isWorking = (one: AppProcess) => one === this.#running;
    await Promise.all([...this.#all].map((one) => one.stop(isWorking(one) || times.kill === 0 ? times : wasInVain)));
  }
}

const aborted = (signal: AbortSignal): Promise<undefined> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve(undefined);
    }
    signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });

const slowed = (file: string): string =>
  inWords({
    code: "dev.file_slowed",
    message: `This file changed in 5 rounds within 10 seconds, so your editor or the app may be writing it by itself: ${safeText(file)}.`,
    where: [safeText(file)],
    fix: "if your editor saves while you type, let it save less often. If the app writes this file, let it write into a folder whose name begins with a dot, or outside of its own folder. Until then, a change of this file alone counts only when it was quiet for 2 seconds.",
  });
