// The one comment that this script keeps on an issue or a pull request. It is written once, then changed, and taken away
// when there is nothing left to say.
import type { GitHub, Issue } from "./github.ts";

const mark = "<!-- frame:triage -->";
/** The writer answered below, in place of filling in the form. From then on, nobody asks again. */
export const answered = "<!-- frame:answered -->";
/** The workflows write with this account. Anybody else could write the mark too. */
export const writer = "github-actions[bot]";

export interface Comment {
  id: number;
  body: string;
  user: { login: string; type: string } | null;
}

export async function ownComments(github: GitHub, { number }: Pick<Issue, "number">): Promise<Comment[]> {
  const all = await github.list<Comment>(`issues/${number}/comments`);
  return all.filter(({ body, user }) => user?.login === writer && user.type === "Bot" && body.startsWith(mark));
}

/** Two runs at once can have written one each. Then the first stays. */
export async function settleComment(
  github: GitHub,
  { number }: Pick<Issue, "number">,
  [first, ...others]: readonly Comment[],
  text: string | undefined,
): Promise<void> {
  const body = text === undefined ? undefined : `${mark}\n${text}`;
  for (const { id } of [...others, ...(first !== undefined && body === undefined ? [first] : [])]) {
    await github.write(`#${number} loses our comment`, "DELETE", `issues/comments/${id}`);
  }
  if (body !== undefined && first === undefined) {
    await github.write(`#${number} gets a comment`, "POST", `issues/${number}/comments`, { body });
  } else if (body !== undefined && first !== undefined && first.body !== body) {
    await github.write(`#${number} gets another text in our comment`, "PATCH", `issues/comments/${first.id}`, { body });
  }
}
