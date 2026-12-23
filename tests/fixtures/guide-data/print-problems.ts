type Place = string | { plugin?: string; file?: string; place?: string };

interface Problem {
  code: string;
  message: string;
  where: readonly Place[];
  fix: string;
}

export function printProblems(problems: readonly Problem[]) {
  for (const { code, message, where, fix } of problems) {
    const places = where.map((at) =>
      typeof at === "string" ? at : [at.plugin, at.file, at.place].filter(Boolean).join(": "),
    );
    console.error(`${code}\n${message}\nWhere: ${places.join(", ")}\nFix: ${fix}`);
  }
}
