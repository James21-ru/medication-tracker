import { useEffect, useMemo, useState } from 'react';
import type { LifeCareData } from '../domain/models';
import { localDay, stockOverview } from '../domain/stock';

export function useStockOverview(data: LifeCareData) {
  const [today, setToday] = useState(() => localDay());
  useEffect(() => {
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      const now = new Date();
      setToday(localDay(now));
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(refresh, midnight.getTime() - now.getTime() + 100);
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return useMemo(() => stockOverview(data, today), [data, today]);
}
