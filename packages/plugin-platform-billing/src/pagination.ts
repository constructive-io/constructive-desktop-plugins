export const PAGE_SIZE = 500;
export const MAX_PAGES = 20;

export type Page<T> = {
  nodes?: (T | null)[] | null;
  pageInfo?: { hasNextPage?: boolean | null; endCursor?: string | null } | null;
};

/**
 * Reads a connection to its end. `complete` is false when the page budget ran
 * out first, so the screen can say its totals are partial instead of showing
 * them as whole.
 */
export async function readAll<T>(
  page: (after: string | undefined) => Promise<Page<T> | null | undefined>,
  maxPages = MAX_PAGES,
): Promise<{ rows: T[]; complete: boolean }> {
  const rows: T[] = [];
  let after: string | undefined;
  for (let read = 0; read < maxPages; read += 1) {
    const connection = await page(after);
    for (const row of connection?.nodes ?? []) if (row != null) rows.push(row);
    const next = connection?.pageInfo?.hasNextPage ? connection.pageInfo.endCursor : null;
    if (!next) return { rows, complete: true };
    after = next;
  }
  return { rows, complete: false };
}
