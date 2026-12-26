/**
 * Code for an app that is started: from its call on, the next COMMIT of whoever has sent `mark` ends the process ("before" it is
 * sent, or "after" the server has answered), or its answer gets lost ("unheard").
 */
export const watchCommit = `import { Socket } from "node:net";
// The connection that has sent the mark. Its COMMIT is where the process ends, or hears nothing more.
function watchCommit(end: string, mark: string) {
  const own = new WeakSet<Socket>();
  const write = Socket.prototype.write as (this: Socket, ...given: unknown[]) => boolean;
  const watched = function (this: Socket, ...given: unknown[]) {
    const sent = Buffer.from(given[0] as Buffer);
    if (sent.includes(mark)) own.add(this);
    if (!own.has(this) || !/COMMIT(?!T)/.test(sent.toString("latin1"))) return write.apply(this, given);
    if (end === "before") process.exit(1);
    const { emit } = this;
    // The first answer of MariaDB only says that it has prepared the statement.
    let answers = process.env.ENGINE === "mariadb" ? 2 : 1;
    this.emit = ((name: string, ...more: unknown[]) => {
      if (name !== "data" || --answers > 0) return emit.call(this, name, ...more);
      if (end === "after") process.exit(1);
      this.destroy();
      return true;
    }) as typeof emit;
    Socket.prototype.write = write as typeof Socket.prototype.write;
    return write.apply(this, given);
  };
  Socket.prototype.write = watched as typeof Socket.prototype.write;
}`;
