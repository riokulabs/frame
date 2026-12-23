interface Problem {
  code: string;
  message: string;
  where: string[];
  fix: string;
}

export function printProblems(problems: Problem[]) {
  for (const { code, message, where, fix } of problems) {
    console.error(`${code}\n${message}\nWhere: ${where.join(", ")}\nFix: ${fix}`);
  }
}
