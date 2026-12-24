// The text of an issue as GitHub writes it from a form, and that of a pull request.
export const inForm = (answers: Readonly<Record<string, string>>) =>
  Object.entries(answers)
    .map(([heading, answer]) => `### ${heading}\n\n${answer === "" ? "_No response_" : answer}\n`)
    .join("\n");

export const boxes = "- [x] I looked for an issue like this one\n- [x] No secrets";
export const bug = {
  "What happens": "It stops.",
  "What should happen": "It goes on.",
  "The shortest way to see it": "https://example.org/repository",
  "Which part": "Routes and HTTP",
  "Kind of version": "Alpha",
  Version: "0.1.0-alpha.3",
  "Did it work before": "No, or this is the first version that I use",
  "Last version where it worked": "",
  "Node.js": "26.15.1",
  Database: "PostgreSQL 17",
  "Where the app runs": "Its own server",
  System: "Linux",
  Log: "```shell\n### Version\n**Kind**\n```",
  "Before you send it": boxes,
};
export const task = {
  Kind: "Performance",
  Result: "It is faster.",
  "Not included": "",
  "How it is proven": "A test.",
  "Which part": "Checks and CI",
  "Waits for": "",
};

export const pullText = (answers: Readonly<Record<string, string>> = {}) =>
  Object.entries({
    "What and why": "It closes the connection.",
    Issue: "Closes #12",
    "How it was tested": "`node --test`",
    "Breaking changes": "None",
    ...answers,
  })
    .map(([heading, answer]) => `## ${heading}\n\n<!-- A hint: Closes #99 -->\n\n${answer}\n`)
    .join("\n");
