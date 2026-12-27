// What people do with the app during the trial: they read, search and change, at fixed times, whether or not earlier requests were
// answered. Around a kill, one server gets more of it.
import { createHmac } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { EndedEntry, RequestKind } from "../support/lists.ts";
import type { Call, Sender, Wanted } from "../support/sender.ts";

export interface LoadOptions {
  readonly sender: Sender;
  readonly random: () => number;
  /** Signs what the company for payments says. */
  readonly paymentSecret: string;
}
interface Customer {
  readonly id: string;
  version: number;
  isChanging: boolean;
}

const perSecond = 100;
/** So many people use the app. While all of them wait for an answer, nobody asks anything new. */
const mostWaiting = 300;
/** Of 100 requests, 80 read and 5 search. The changes come by turns, so that there is always something to send and to pay. */
const changes = [
  ...["project.create", "customer.change", "invoice.create", "project.create", "customer.create"],
  ...["customer.create", "customer.change", "project.create", "invoice.pay", "invoice.create"],
  ...["invoice.send", "project.create", "customer.change", "invoice.billLater", "customer.create"],
] as const;
const due = "2099-12-31";
/** Every so many new customers, one comes without the address that it has to have. */
const mistakeEvery = 20;

export class Load {
  readonly #options: LoadOptions;
  readonly #customers: Customer[] = [];
  readonly #changed: Customer[] = [];
  /** Each belongs to one invoice or to one bill, never to two. */
  readonly #projects: string[] = [];
  readonly #drafts: string[] = [];
  readonly #sent: string[] = [];
  /** By the name of the project, which stands in each letter. */
  readonly #invoices = new Map<string, string>();
  readonly #projectNames = new Map<string, string>();
  #newCustomers = 0;
  #count = 0;

  constructor(options: LoadOptions) {
    this.#options = options;
  }

  invoiceIn(letter: string): string {
    return this.#invoices.get(/ for (r\d+):/u.exec(letter)?.[1] ?? "") ?? `none that the sender knows: ${letter}`;
  }

  /** What is there before the load begins. */
  async prepare(): Promise<void> {
    const times = async (count: number, kind: RequestKind) => {
      for (let left = count; left > 0; left -= 10) {
        await Promise.all(Array.from({ length: Math.min(10, left) }, () => this.do(kind)));
      }
    };
    await times(100, "customer.create");
    await times(360, "project.create");
    await times(230, "invoice.create");
    await times(30, "invoice.send");
  }

  /** Ends when the last request was sent, and not when it was answered. */
  async run(seconds: number): Promise<void> {
    const begun = performance.now();
    for (let count = 0; count < seconds * perSecond; count += 1) {
      const wait = begun + (count * 1000) / perSecond - performance.now();
      if (wait > 0) {
        await pause(wait);
      }
      if (this.#options.sender.open < mostWaiting) {
        void this.do(this.#next());
      }
    }
  }

  #next(): RequestKind {
    this.#count += 1;
    // Spread over the second: 37 and 100 have no common divisor.
    const place = (this.#count * 37) % 100;
    return place < 80 ? "customer.read" : place < 85 ? "customer.search" : (changes[place - 85] ?? "customer.read");
  }

  /** Changes at this server until it is gone, always so many at once. */
  async press(server: string, atOnce: number, isGone: () => boolean): Promise<void> {
    const one = async (first: number) => {
      // Every second one goes through the code that works on after saving, and half of these create something.
      const kinds: readonly RequestKind[] = [
        ...(["invoice.send", "customer.create", "invoice.create", "project.create"] as const),
        ...(["invoice.send", "customer.change", "invoice.create", "project.create"] as const),
      ];
      for (let count = first; !isGone(); count += 1) {
        await this.do(kinds[count % kinds.length] ?? "customer.create", server);
      }
    };
    await Promise.all(Array.from({ length: atOnce }, (_, first) => one(first)));
  }

  startMany(kind: RequestKind, count: number): void {
    for (let index = 0; index < count; index += 1) {
      void this.do(kind);
    }
  }

  async do(kind: RequestKind, to?: string): Promise<void> {
    const at = to === undefined ? {} : { to };
    const taken = this.#begin(kind, to !== undefined);
    if (taken === undefined) {
      return this.#newCustomer(at); // There is nothing to send, to pay or to change now.
    }
    const ended = await this.#options.sender.send({ ...taken.wanted, ...at });
    taken.done(ended, ended.status !== undefined && ended.status < 400);
  }

  /** `isSlow`: with the code that works on after saving, if there is any for this kind. */
  #begin(
    kind: RequestKind,
    isSlow: boolean,
  ): { wanted: Wanted; done: (ended: EndedEntry, isConfirmed: boolean) => void } | undefined {
    if (kind === "customer.read") {
      const customer = this.#any(this.#options.random() < 0.5 ? this.#changed : this.#customers);
      return customer && { wanted: { kind, about: customer.id, call: () => get(customer.id) }, done: () => {} };
    }
    if (kind === "customer.search") {
      return { wanted: { kind, call: () => search(this.#options.random) }, done: () => {} };
    }
    if (kind === "customer.change") {
      return this.#change();
    }
    if (kind === "project.create") {
      return this.#newProject();
    }
    if (kind === "invoice.create" || kind === "invoice.billLater") {
      return this.#ofProject(kind, isSlow);
    }
    return kind === "invoice.send" || kind === "invoice.pay" ? this.#ofInvoice(kind) : undefined;
  }

  /** Half of them have an ID of the sender's own, and no repeat key. */
  async #newCustomer(at: { readonly to?: string }): Promise<void> {
    this.#newCustomers += 1;
    const kind = "customer.create";
    const isMistake = this.#newCustomers % mistakeEvery === 0;
    const own = this.#newCustomers % 2 === 1 ? newId(this.#options.random) : undefined;
    const call = (request: string, key: string): Call => ({
      ...{ method: "POST", path: "/api/v1/customers" },
      ...(own === undefined && { headers: keyed(key) }),
      body: {
        ...{ name: request, ...(own !== undefined && { id: own }) },
        ...(!isMistake && { email: `${request}@example.com` }),
      },
    });
    const about = own === undefined ? {} : { about: own };
    const { status = 500, record } = await this.#options.sender.send({
      ...{ kind, call, ...about, ...at },
      ...(isMistake && { expectsRefusal: true }),
    });
    if (status < 400 && record !== undefined) {
      this.#customers.push({ id: record.id, version: 1, isChanging: false });
    }
  }

  /** One after the other for each customer, or nobody could say which change was the last one. */
  #change() {
    const customer = this.#any(this.#customers.filter(({ isChanging }) => !isChanging));
    if (customer === undefined) {
      return undefined;
    }
    customer.isChanging = true;
    const wanted: Wanted = {
      ...{ kind: "customer.change", about: customer.id },
      call: (name, key) => ({
        ...{ method: "PATCH", path: `/api/v1/customers/${customer.id}`, body: { name } },
        // A change that replaces a value says which version it has seen.
        headers: { ...keyed(key), "If-Match": `"${customer.version}"` },
      }),
    };
    const done = ({ record }: EndedEntry) => {
      customer.isChanging = false;
      customer.version = record?.version ?? customer.version;
      this.#changed.push(customer);
      if (this.#changed.length > 50) {
        this.#changed.shift();
      }
    };
    return { wanted, done };
  }

  #newProject() {
    const customer = this.#any(this.#customers);
    const wanted: Wanted = {
      kind: "project.create",
      call: (name, key) => ({
        ...{ method: "POST", path: "/api/v1/projects", headers: keyed(key) },
        body: { name, customer: customer?.id },
      }),
    };
    const done = ({ request, record }: EndedEntry, isConfirmed: boolean) => {
      if (isConfirmed && record !== undefined) {
        this.#projects.push(record.id);
        this.#projectNames.set(record.id, request);
      }
    };
    return customer && { wanted, done };
  }

  #ofProject(kind: "invoice.create" | "invoice.billLater", isSlow: boolean) {
    const project = this.#projects.shift();
    if (project === undefined) {
      return undefined;
    }
    const total = { amount: "120.00", currency: "EUR" };
    const wanted: Wanted = {
      ...{ kind, about: project },
      call: (_, key) => {
        const at = { method: "POST", headers: keyed(key) } as const;
        if (kind === "invoice.billLater") {
          return { ...at, path: `/projects/${project}/invoices/next-week`, body: { due } };
        }
        return isSlow
          ? { ...at, path: "/invoices/drafts", body: { project, due } }
          : { ...at, path: "/api/v1/invoices", body: { project, total, due } };
      },
    };
    const done = ({ record }: EndedEntry, isConfirmed: boolean) => {
      if (kind === "invoice.create" && isConfirmed && record !== undefined) {
        this.#drafts.push(record.id);
        this.#invoices.set(this.#projectNames.get(project) ?? "", record.id);
      }
    };
    return { wanted, done };
  }

  #ofInvoice(kind: "invoice.send" | "invoice.pay") {
    const invoice = (kind === "invoice.send" ? this.#drafts : this.#sent).shift();
    if (invoice === undefined) {
      return undefined;
    }
    const wanted: Wanted = {
      ...{ kind, about: invoice },
      call: (request, key) =>
        kind === "invoice.send"
          ? { method: "POST", path: `/invoices/${invoice}/send`, headers: keyed(key) }
          : paid(this.#options.paymentSecret, `evt_${request}`, invoice),
    };
    const done = (_: EndedEntry, isConfirmed: boolean) => {
      if (kind === "invoice.send" && isConfirmed) {
        this.#sent.push(invoice);
      }
    };
    return { wanted, done };
  }

  #any<One>(all: readonly One[]): One | undefined {
    return all[Math.floor(this.#options.random() * all.length)];
  }
}

const keyed = (key: string) => ({ "Idempotency-Key": key });
const get = (customer: string): Call => ({ method: "GET", path: `/api/v1/customers/${customer}` });

/** A name is about a person, so it does not stand in the address. */
const search = (random: () => number): Call => ({
  ...{ method: "POST", path: "/api/v1/customers/.query" },
  body: {
    where: { field: "name", op: "istartsWith", value: `r000${Math.floor(random() * 1000)}` },
    ...{ select: ["name"], limit: 10 },
  },
});

/** The text is signed as it goes out, and the time in it is that of this attempt. */
function paid(secret: string, id: string, invoice: string): Call {
  const body = { id, type: "invoice.paid", data: { object: { metadata: { invoice } } } };
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret)
    .update(`${time}.${JSON.stringify(body)}`)
    .digest("hex");
  return {
    ...{ method: "POST", path: "/webhooks/stripe", body },
    headers: { "Stripe-Signature": `t=${time},v1=${signature}` },
  };
}

/** A version 7, as the app takes them from outside. */
function newId(random: () => number): string {
  const digits = (count: number) =>
    Array.from({ length: count }, () => Math.floor(random() * 16).toString(16)).join("");
  const time = Date.now().toString(16).padStart(12, "0");
  return `${time.slice(0, 8)}-${time.slice(8)}-7${digits(3)}-8${digits(3)}-${digits(12)}`;
}

/** Random numbers that are the same each time for one seed. */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}
