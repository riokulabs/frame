// Talks to the API of GitHub. In a report, nothing is written: each change is only printed.

export interface Issue {
  number: number;
  state: "open" | "closed";
  body: string | null;
  comments: number;
  labels: { name: string }[];
  user: { login: string; type: string } | null;
  author_association: string;
  /** Only somebody of the team can change them. */
  assignees: { login: string }[];
  /** Only a pull request has it: the API lists both as issues. */
  pull_request?: object;
}

export interface Pull {
  number: number;
  state: "open" | "closed";
  title: string;
  body: string | null;
  /** Null while GitHub still works it out. */
  mergeable: boolean | null;
  labels: { name: string }[];
  user: { login: string; type: string } | null;
  base: { ref: string; repo: { full_name: string } };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
}

/** One line of the history of an issue. */
export interface LabelEvent {
  event: string;
  label?: { name: string };
  /** Null if the account is gone. */
  actor: { login: string } | null;
}

export interface GitHub {
  /** Undefined if there is no such thing. */
  read<T>(path: string): Promise<T | undefined>;
  /** All pages of a list. */
  list<T>(path: string): Promise<T[]>;
  /** `what` is printed, so it holds no text of a stranger: GitHub reads some lines of the output as commands. */
  write(what: string, method: "POST" | "PATCH" | "DELETE", path: string, body?: object): Promise<void>;
}

export interface Settings {
  api: string;
  repository: string;
  token: string;
  isReport: boolean;
}

const pageSize = 100;
/** A mistake in here must not be able to change every issue at once. */
export const mostChanges = 100;

export function connect({ api, repository, token, isReport }: Settings): GitHub {
  let changes = 0;
  async function call(method: string, path: string, body?: object): Promise<Response> {
    const response = await fetch(`${api}/repos/${repository}/${path}`, {
      method,
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}` },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => undefined);
    if (response === undefined) {
      throw new Error(`GitHub did not answer ${method} ${path}. Run this again.`);
    }
    if (!response.ok && response.status !== 404) {
      throw new Error(`GitHub answered ${method} ${path} with HTTP ${response.status}.`);
    }
    return response;
  }
  async function read<T>(path: string): Promise<T | undefined> {
    const response = await call("GET", path);
    return response.status === 404 ? undefined : ((await response.json()) as T);
  }
  return {
    read,
    async list<T>(path: string) {
      const all: T[] = [];
      for (let page = 1; ; page += 1) {
        const found = await read<T[]>(`${path}${path.includes("?") ? "&" : "?"}per_page=${pageSize}&page=${page}`);
        if (!Array.isArray(found)) {
          throw new Error(`GitHub gave no list for ${path}.`);
        }
        all.push(...found);
        if (found.length < pageSize) {
          return all;
        }
      }
    },
    async write(what, method, path, body) {
      changes += 1;
      if (changes > mostChanges) {
        throw new Error(`This run wants to change more than ${mostChanges} things, so it stops here.`);
      }
      console.log(`${isReport ? "Would change" : "Changes"}: ${what}`);
      // Somebody can have taken away in the meantime what this run wants to take away.
      if (!isReport && (await call(method, path, body)).status === 404 && method !== "DELETE") {
        throw new Error(`GitHub does not find ${path}.`);
      }
    },
  };
}

/** Adds and removes labels of an issue or a pull request, and leaves every other label alone. */
export async function changeLabels(
  github: GitHub,
  { number, labels }: Pick<Issue, "number" | "labels">,
  { add = [], remove = [] }: { add?: readonly string[]; remove?: readonly string[] },
): Promise<void> {
  const now = new Set(labels.map(({ name }) => name));
  const added = [...new Set(add)].filter((label) => !now.has(label));
  if (added.length > 0) {
    await github.write(`#${number} gets ${added.join(", ")}`, "POST", `issues/${number}/labels`, { labels: added });
  }
  for (const label of new Set(remove)) {
    if (now.has(label) && !add.includes(label)) {
      await github.write(`#${number} loses ${label}`, "DELETE", `issues/${number}/labels/${encodeURIComponent(label)}`);
    }
  }
}
