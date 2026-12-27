// Runs in the browser: the invoices of a project, as they are now. Each message says only which invoice to read again.

/**
 * `listen` opens the stream, `read` asks an address and gives its answer, and `show` gets the whole list each time.
 * `signedOut` is called when nobody is signed in any more. `wait` is for tests: when it tries again.
 */
export function followInvoices(project, { listen, read, show, signedOut, wait = (work) => setTimeout(work, 5000) }) {
  const invoices = new Map();
  let last = Promise.resolve();
  // One after the other, so an old answer never comes after a newer one.
  const next = (work) => {
    last = last.then(work).then(() => show([...invoices.values()].sort((a, b) => a.due.localeCompare(b.due))));
    return last.catch(() => {}); // The connection is gone. The stream comes back, and with it "ready".
  };
  const readAll = async () => {
    const answer = await read(`/api/v1/invoices?filter[project]=${project}&limit=200`);
    const { records } = await answer.json();
    invoices.clear();
    for (const invoice of records) {
      invoices.set(invoice.id, invoice);
    }
  };
  const readOne = async (id) => {
    const answer = await read(`/api/v1/invoices/${id}`);
    if (answer.ok) {
      invoices.set(id, await answer.json());
    } else {
      invoices.delete(id);
    }
  };
  const begin = () => {
    const updates = listen(`/projects/${project}/invoices/live`);
    updates.addEventListener("ready", () => next(readAll));
    updates.addEventListener("change", ({ data }) => next(() => readOne(JSON.parse(data).id)));
    updates.addEventListener("gone", ({ data }) => next(async () => invoices.delete(JSON.parse(data).id)));
    // After an answer that is not 200, a browser does not come back by itself.
    updates.addEventListener("error", async () => {
      if (updates.readyState === 2) {
        const isSignedIn = await read("/.auth/me")
          .then((answer) => answer.json())
          .then(({ data }) => data.signedIn)
          .catch(() => true); // Nobody can say it now, such as while the app starts anew.
        isSignedIn ? wait(begin) : signedOut();
      }
    });
    return updates;
  };
  return begin();
}

if (globalThis.document !== undefined) {
  const list = document.querySelector("ul");
  const say = (text) => Object.assign(document.createElement("li"), { textContent: text });
  followInvoices(document.body.dataset.project, {
    listen: (address) => new EventSource(address),
    read: (address) => fetch(address),
    show: (invoices) =>
      list.replaceChildren(
        ...invoices.map(({ due, status, total }) => say(`${due}: ${total.amount} ${total.currency}, ${status}`)),
      ),
    signedOut: () => list.replaceChildren(say("Sign in again to see the invoices.")),
  });
}
