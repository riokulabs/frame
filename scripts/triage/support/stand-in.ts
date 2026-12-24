// Stands in for GitHub: it keeps issues, pull requests, labels and comments, and notes every change.
import type { TestContext } from "node:test";
import type { Comment } from "../comment.ts";
import { connect, type GitHub, type Issue, type Pull } from "../github.ts";

export const bot = { login: "github-actions[bot]", type: "Bot" };
export const mia = { login: "mia", type: "User" };

type Labelled<T> = Partial<Omit<T, "labels">> & { labels?: string[] };
const named = (labels: string[] = []) => labels.map((name) => ({ name }));

export function standIn() {
  const issues = new Map<number, Issue>();
  const pulls = new Map<number, Pull>();
  const comments = new Map<number, Comment & { issue: number }>();
  const labels = new Map<string, { name: string; color: string; description: string | null }>();
  /** Who has set which label, in the order in which it happened. */
  const events: { issue: number; event: string; label: { name: string }; actor: { login: string } }[] = [];
  const files: string[] = ["packages/core/http/package.json", "README.md"];
  const changes: string[] = [];
  const world = {
    ...{ issues, pulls, comments, labels, events, files, changes },
    issue(number: number, { labels: given, ...rest }: Labelled<Issue> = {}) {
      const usual = { state: "open", body: "", comments: 0, user: mia, author_association: "NONE" } as const;
      const assignees: Issue["assignees"] = [];
      issues.set(number, { number, ...usual, assignees, ...rest, labels: named(given) });
    },
    pull(number: number, { labels: given, ...rest }: Labelled<Pull> = {}) {
      const head = { ref: "patch", sha: "a".repeat(40), repo: { full_name: "mia/frame" } };
      const usual = { state: "open", title: "fix(http): a thing", body: "", mergeable: true, user: mia } as const;
      pulls.set(number, {
        number,
        ...usual,
        base: { ref: "main", repo: { full_name: "kite/frame" } },
        head,
        ...rest,
        labels: named(given),
      });
    },
    comment(issue: number, body: string, user: Comment["user"] = bot) {
      const id = comments.size + 1;
      comments.set(id, { id, issue, body, user });
    },
    labelsOf: (number: number) => (issues.get(number) ?? pulls.get(number))?.labels.map(({ name }) => name).sort(),
    commentsOf: (number: number) => [...comments.values()].filter(({ issue }) => issue === number),
    /** The answer to one request: its status and what it holds. */
    answer(method: string, address: string, body?: unknown): [status: number, content: unknown] {
      const url = new URL(address);
      const path = decodeURIComponent(url.pathname).replace("/repos/kite/frame/", "");
      if (method !== "GET") {
        changes.push(`${method} ${path}`);
      }
      return answerTo(world, { method, path, query: url.searchParams, body: Object(body) }) ?? [404, {}];
    },
  };
  return world;
}
export type World = ReturnType<typeof standIn>;

interface Request {
  method: string;
  path: string;
  query: URLSearchParams;
  body: Record<string, unknown>;
}
type Answer = [status: number, content: unknown] | undefined;

function answerTo(world: World, request: Request): Answer {
  const { method, path, query } = request;
  const page = (all: unknown[]): Answer => {
    const [size, number] = [Number(query.get("per_page")), Number(query.get("page") ?? 1)];
    return [200, all.slice(size * (number - 1), size * number)];
  };
  const [, kind = "", id = "", rest = ""] = /^(\w+)(?:\/([^/]+))?(?:\/(.+))?$/u.exec(path) ?? [];
  if (method === "GET" && path === "issues") {
    const label = query.get("labels");
    const all = [...world.issues.values()].map((one) => ({ ...one, comments: world.commentsOf(one.number).length }));
    const pulls = [...world.pulls.values()].map((one) => ({ ...one, comments: 0, pull_request: {} }));
    const isWanted = ({ state, labels }: Pick<Issue, "state" | "labels">) =>
      (query.get("state") === "all" || state === "open") && (!label || labels.some(({ name }) => name === label));
    return page([...all, ...pulls].filter(isWanted));
  }
  if (method === "GET" && path === "pulls") {
    const isWanted = ({ state, head }: Pull) =>
      (query.get("state") === "all" || state === "open") &&
      (!query.has("head") || query.get("head") === `${head.repo?.full_name.split("/")[0]}:${head.ref}`);
    return page([...world.pulls.values()].filter(isWanted));
  }
  if (method === "GET" && path.startsWith("git/trees/")) {
    return [200, { tree: world.files.map((file) => ({ path: file })) }];
  }
  if (kind === "labels") {
    return ofLabels(world, request, path.slice("labels/".length));
  }
  if (kind === "pulls") {
    const pull = world.pulls.get(Number(id));
    return pull && [200, pull];
  }
  if (path.startsWith("issues/comments/")) {
    return ofComment(world, request, Number(rest));
  }
  return kind === "issues" ? ofIssue(world, request, Number(id), rest) : undefined;
}

function ofIssue(world: World, { method, body }: Request, number: number, rest: string): Answer {
  const issue = world.issues.get(number) ?? world.pulls.get(number);
  if (issue === undefined) {
    return undefined;
  }
  if (rest === "comments") {
    if (method === "POST") {
      world.comment(number, String(body["body"]));
    }
    return [200, world.commentsOf(number)];
  }
  if (rest === "events") {
    return [200, world.events.filter((one) => one.issue === number)];
  }
  if (rest === "labels") {
    const added = named(body["labels"] as string[]);
    issue.labels.push(...added);
    world.events.push(...added.map((label) => ({ issue: number, event: "labeled", label, actor: bot })));
  } else if (rest.startsWith("labels/")) {
    const at = issue.labels.findIndex(({ name }) => name === rest.slice("labels/".length));
    return at === -1 ? undefined : [200, issue.labels.splice(at, 1)];
  } else if (method === "PATCH") {
    Object.assign(issue, body);
  }
  const isPull = world.pulls.has(number) ? { pull_request: {} } : {};
  return [200, { ...issue, ...isPull, comments: world.commentsOf(number).length }];
}

function ofComment(world: World, { method, body }: Request, id: number): Answer {
  const comment = world.comments.get(id);
  if (comment === undefined) {
    return undefined;
  }
  if (method === "DELETE") {
    world.comments.delete(id);
  } else {
    comment.body = String(body["body"]);
  }
  return [200, comment];
}

function ofLabels({ labels }: World, { method, body }: Request, name: string): Answer {
  if (method === "GET") {
    return [200, [...labels.values()]];
  }
  const { new_name: other = body["name"], ...rest } = body;
  if (method !== "POST" && !labels.delete(name)) {
    return undefined;
  }
  if (method !== "DELETE") {
    labels.set(String(other), { ...rest, name: String(other) } as never);
  }
  return [200, {}];
}

/** Connects the script to this GitHub, without any network, and keeps what it prints. */
export function connected(t: TestContext, world: World, isReport = false): GitHub & { said: string[] } {
  t.mock.method(globalThis, "fetch", async (address: string, { method = "GET", body }: RequestInit = {}) => {
    const [status, content] = world.answer(method, address, body === undefined ? undefined : JSON.parse(String(body)));
    return new Response(JSON.stringify(content), { status });
  });
  const said: string[] = [];
  t.mock.method(console, "log", (line: string) => said.push(line));
  const settings = { api: "https://api.example.invalid", repository: "kite/frame", token: "none", isReport };
  return Object.assign(connect(settings), { said });
}
