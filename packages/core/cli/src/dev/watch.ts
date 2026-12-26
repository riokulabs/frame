// Says when files of the app have changed and nothing more comes (RFC 55 rules 13 and 14).
import { type FSWatcher, watch } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { type AppFiles, changedIn, type Marks } from "./files.ts";
import { type Pace, Waiting } from "./pace.ts";

const betweenLooks = 2_000;

export interface Change {
  readonly files: readonly string[];
  readonly now: Marks;
  /** When the first of them was seen, by `performance.now()`. */
  readonly since: number;
}

export class Watch {
  readonly #files: AppFiles;
  readonly #pace: Pace;
  readonly #watchers = new Map<string, FSWatcher>();
  #somethingSaid = Promise.withResolvers<void>();

  constructor(files: AppFiles, pace: Pace) {
    this.#files = files;
    this.#pace = pace;
  }

  async look(): Promise<Marks> {
    const found = await this.#files.look();
    this.#listenIn(new Set(this.#files.folders));
    return found;
  }

  /** Waits until the files are other ones than `before`, and quiet. Nothing after `signal`. */
  async change(before: Marks, signal: AbortSignal): Promise<Change | undefined> {
    while (!signal.aborted) {
      const now = await this.look();
      const files = changedIn(before, now);
      if (files.length > 0) {
        const change = await this.#quiet({ files, now, since: performance.now() }, before, signal);
        if (change !== undefined) {
          return change;
        }
      } else {
        await this.#next(betweenLooks, signal);
      }
    }
    return undefined;
  }

  /** Nothing if it was taken back meanwhile. */
  async #quiet(first: Change, before: Marks, signal: AbortSignal): Promise<Change | undefined> {
    let change = first;
    const waiting = new Waiting(this.#pace);
    waiting.changed(first.files, first.since);
    while (!signal.aborted) {
      const left = waiting.until - performance.now();
      if (left <= 0) {
        return change.files.length === 0 ? undefined : change;
      }
      await this.#next(Math.min(left, betweenLooks), signal);
      const now = await this.look();
      const more = changedIn(change.now, now);
      if (more.length > 0) {
        waiting.changed(more, performance.now());
        change = { files: changedIn(before, now), now, since: first.since };
      }
    }
    return undefined;
  }

  close(): void {
    this.#listenIn(new Set());
  }

  /** Ends early when a folder says something. That alone is not enough: about one that was replaced, it says nothing more. */
  async #next(milliseconds: number, signal: AbortSignal): Promise<void> {
    const over = new AbortController(); // Otherwise each timer would live on, and listen to `signal`.
    const either = AbortSignal.any([signal, over.signal]);
    await Promise.race([
      this.#somethingSaid.promise,
      pause(milliseconds, undefined, { signal: either }).catch(() => undefined),
    ]);
    over.abort();
    this.#somethingSaid = Promise.withResolvers();
  }

  #listenIn(folders: ReadonlySet<string>): void {
    for (const [folder, watcher] of this.#watchers) {
      if (!folders.has(folder)) {
        watcher.close();
        this.#watchers.delete(folder);
      }
    }
    for (const folder of folders) {
      if (!this.#watchers.has(folder)) {
        try {
          const watcher = watch(folder, (event, name) => {
            if (this.#files.isWorthLook(folder, event, name)) {
              this.#somethingSaid.resolve();
            }
          });
          // Without it, for example when the system has no more of them, the look every two seconds is there.
          watcher.on("error", () => watcher.close());
          this.#watchers.set(folder, watcher);
        } catch {}
      }
    }
  }
}
