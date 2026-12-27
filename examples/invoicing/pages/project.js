// Runs in the browser: the invoices of a project, as they are now. Each message says only which invoice to read again.

/**
 * `listen` opens the stream, `read` asks an address and gives its answer, and `show` gets the whole list each time.
 * `signedOut` is called when nobody is signed in any more. `wait` is for tests: when it tries again.
 */
export function followInvoices(project, { listen, read, show, signedOut, wait = (work) => setTimeout(work, 5000) }) {
  const invoices = new Map();
  let updates;
  let last = Promise.resolve();
  let readsAgain = false;
  // One after the other, so an old answer never comes after a newer one. If one fails, the next ones go on.
  const next = (work) => {
    last = last
      .then(work)
      .then(() => show([...invoices.values()].sort((a, b) => a.due.localeCompare(b.due))))
      .catch(failed);
  };
  const failed = ({ status }) => {
    if (status === 401) {
      updates.close();
      signedOut();
    } else if (!readsAgain) {
      readsAgain = true; // Nobody knows what is missing now, so all of it is read again.
      wait(() => {
        readsAgain = false;
        next(readAll);
      });
    }
  };
  /** Nothing if it is not there. Any other answer says nothing about the invoice, such as 503 while the app is busy. */
  const get = async (address) => {
    const answer = await read(address);
    if (!answer.ok && answer.status !== 404) {
      throw Object.assign(new Error("The app did not answer."), { status: answer.status });
    }
    return answer.ok ? answer.json() : undefined;
  };
  const readAll = async () => {
    const { records } = (await get(`/api/v1/invoices?filter[project]=${project}&limit=200`)) ?? { records: [] };
    invoices.clear();
    for (const invoice of records) {
      invoices.set(invoice.id, invoice);
    }
  };
  const readOne = async (id) => {
    const invoice = await get(`/api/v1/invoices/${id}`);
    if (invoice === undefined) {
      invoices.delete(id);
    } else {
      invoices.set(id, invoice);
    }
  };
  const begin = () => {
    updates = listen(`/projects/${project}/invoices/live`);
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
