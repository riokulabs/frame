// Makes the labels on GitHub fit the file .github/labels.yml.
import type { GitHub } from "./github.ts";

interface Label {
  name: string;
  color: string;
  description: string | null;
}

/** Reads only the form that the file has: three lines for each label. Anything else is a mistake in the file. */
export function readLabels(text: string): Label[] {
  const lines = text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("#"));
  const labels: Label[] = [];
  for (let index = 0; index < lines.length; index += 3) {
    const three = lines.slice(index, index + 3).join("\n");
    const [, name = "", color = "", description = ""] =
      /^- name: "([^"\\]{1,50})"\n {2}color: "([0-9a-f]{6})"\n {2}description: "([^"\\]{1,100})"$/u.exec(three) ?? [];
    if (name === "") {
      throw new Error(
        `.github/labels.yml has another form at label ${index / 3 + 1}. Write name, color and description.`,
      );
    }
    labels.push({ name, color, description });
  }
  const names = labels.map(({ name }) => name.toLowerCase());
  if (labels.length === 0 || new Set(names).size < names.length) {
    throw new Error(".github/labels.yml is empty, or has a label twice.");
  }
  return labels;
}

export async function fitLabels(github: GitHub, wanted: readonly Label[]): Promise<void> {
  const now = await github.list<Label>("labels");
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  for (const { name, color, description } of wanted) {
    const found = now.find((label) => same(label.name, name));
    if (found === undefined) {
      await github.write(`new label ${name}`, "POST", "labels", { name, color, description });
    } else if (found.name !== name || !same(found.color, color) || found.description !== description) {
      const body = { new_name: name, color, description };
      await github.write(`label ${name}`, "PATCH", `labels/${encodeURIComponent(found.name)}`, body);
    }
  }
  for (const { name } of now.filter((label) => !wanted.some((one) => same(one.name, label.name)))) {
    const path = encodeURIComponent(name);
    const used = await github.read<unknown[]>(`issues?state=all&per_page=1&labels=${path}`);
    if (used?.length === 0) {
      await github.write(`label ${name} goes`, "DELETE", `labels/${path}`);
    } else {
      console.log(`Label ${name} is not in the file, but something still has it. It stays.`);
    }
  }
}
