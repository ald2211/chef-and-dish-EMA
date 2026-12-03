import { useState } from 'react';

interface CursorPage<Row> {
  data: Row[];
  pagination: { nextCursor: string | null };
}

export function useBillingPagination<Row>(scope: string, query: {
  data: { pages: CursorPage<Row>[] } | undefined;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => Promise<{ data: { pages: CursorPage<Row>[] } | undefined }>;
}) {
  const [position, setPosition] = useState({ scope, index: 0 });
  const pages = query.data?.pages;
  const index = position.scope === scope ? Math.min(position.index, Math.max(0, (pages?.length ?? 1) - 1)) : 0;
  const page = pages?.[index];
  const hasNext = Boolean(page?.pagination.nextCursor);

  async function next() {
    if (!hasNext || query.isFetching) return;
    const target = index + 1;
    const loaded = pages?.[target] ?? (await query.fetchNextPage()).data?.pages[target];
    if (loaded) setPosition((current) => current === position ? { scope, index: target } : current);
  }

  return {
    page,
    reset: () => setPosition({ scope, index: 0 }),
    controls: {
      index, hasNext, busy: query.isFetching, loadingNext: query.isFetchingNextPage,
      onFirst: () => setPosition({ scope, index: 0 }),
      onPrevious: () => setPosition({ scope, index: Math.max(0, index - 1) }),
      onNext: () => void next()
    }
  };
}
