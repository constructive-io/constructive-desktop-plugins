/** After a save, the entries that build on the saved version build on the new commit. Others keep their own version. */
export function rebase<T extends { commitId?: string }>(entries: T[], base: string | undefined, commitId: string): T[] {
  return entries.map((entry) => (entry.commitId === base ? { ...entry, commitId } : entry));
}
