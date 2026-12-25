export function verdict(problems: string[], expected: RegExp[]) {
  return {
    unexpected: problems.filter((problem) => !expected.some((pattern) => pattern.test(problem))),
    missing: expected.filter((pattern) => !problems.some((problem) => pattern.test(problem))),
  };
}
