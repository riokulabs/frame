// Runs in a container beside the last server of a trial: asks the app how many records of each kind there are.
const [, , url = ""] = process.argv;
const counts: Record<string, number> = {};
for (const collection of ["customers", "projects", "invoices"]) {
  const answer = await fetch(`${url}/api/v1/${collection}/.query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env["TRIAL_TOKEN"]}`, "Content-Type": "application/json" },
    body: JSON.stringify({ count: "exact", limit: 1 }),
  });
  const text = await answer.text();
  if (!answer.ok) {
    throw new Error(`${collection}: ${answer.status} ${text}`);
  }
  const { count } = JSON.parse(text);
  counts[collection] = Number(count?.count ?? count);
  if (!Number.isInteger(counts[collection])) {
    throw new Error(`${collection}: no count in ${text.slice(0, 200)}`);
  }
}
process.stdout.write(`counted ${JSON.stringify(counts)}\n`);
