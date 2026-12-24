/** The foods of this list that are products of Open Food Facts, each once. A shared dish or meal prep box keeps them, so that
 * the credit stays with the meal. */
export function offProductIds(foodIds: readonly unknown[]): string[] | undefined {
  const ids = foodIds.filter((id): id is string => typeof id === 'string' && /^off_(?:\d{8}|\d{12,14})$/.test(id));
  return ids.length ? [...new Set(ids)].slice(0, 30) : undefined;
}
