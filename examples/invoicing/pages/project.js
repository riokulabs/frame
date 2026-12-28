// Runs in the browser: the invoices of a project, as they are now. Each message says only which invoice to read again.
const { project } = document.body.dataset;
const list = document.querySelector("ul");
const invoices = new Map();
let updates;
let readsAgain = false;
let isOver = false;
let last = Promise.resolve();

const line = (text) => Object.assign(document.createElement("li"), { textContent: text });
const show = () =>
  list.replaceChildren(
    ...[...invoices.values()]
      .sort((a, b) => a.due.localeCompare(b.due))
      .map(({ due, status, total }) => line(`${due}: ${total.amount} ${total.currency}, ${status}`)),
  );
/** Otherwise it would go on asking, and show an old list as if it were right. */
const endWith = (text) => {
  isOver = true;
  updates.close();
  list.replaceChildren(line(text));
};

/** One after the other, so an old answer never comes after a newer one. If one fails, the next ones go on. */
const next = (work) => {
  last = last
    .then(async () => {
      if (!isOver) {
        await work();
        show();
      }
    })
    .catch(failed);
};
const failed = ({ status }) => {
  if (status === 401) {
    endWith("Sign in again to see the invoices.");
  } else if (status === 403) {
    endWith("You may not see these invoices any more.");
  } else if (!readsAgain) {
    readsAgain = true; // Nobody knows what is missing now, so all of it is read again.
    setTimeout(() => {
      readsAgain = false;
      next(readAll);
    }, 5000);
  }
};
/** Nothing if it is not there. Any other answer says nothing about the invoice, such as 503 while the app is busy. */
const get = async (address) => {
  const answer = await fetch(address);
  if (!answer.ok && answer.status !== 404) {
    throw Object.assign(new Error("The app did not answer."), { status: answer.status });
  }
  return answer.ok ? answer.json() : undefined;
};
/** 200 at most. A project with more needs the next ones too, with `after`. */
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

const listen = () => {
  if (isOver) {
    return;
  }
  updates = new EventSource(`/projects/${project}/invoices/live`);
  updates.addEventListener("ready", () => next(readAll));
  updates.addEventListener("change", ({ data }) => next(() => readOne(JSON.parse(data).id)));
  updates.addEventListener("gone", ({ data }) => next(async () => invoices.delete(JSON.parse(data).id)));
  // After an answer that is not 200, a browser does not come back by itself. The list says whether it makes sense to try again.
  updates.addEventListener("error", () => {
    if (updates.readyState === EventSource.CLOSED) {
      next(readAll);
      setTimeout(listen, 5000);
    }
  });
};
listen();
