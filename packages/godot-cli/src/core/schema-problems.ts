/**
 * Each schema issue as one short line naming its field's dotted path (`recipe.lateWait: missing (a
 * number)`), so a refusal says which field to fix without its details being read.
 *
 * @param issues - The issues of a failed zod parse @returns One line an issue, its path first
 * unless it is the input's own
 * @returns Each schema issue as one short line naming its field's dotted path.
 */
export function schemaProblems(
  issues: readonly Readonly<{ message: string; path: readonly PropertyKey[] }>[],
): string[] {
  return issues.map((issue) => {
    const message = issue.message.replace(
      /^Invalid input: expected (\w+), received undefined$/u,
      'missing (a $1)',
    )
    return issue.path.length === 0 ? message : `${issue.path.map(String).join('.')}: ${message}`
  })
}
