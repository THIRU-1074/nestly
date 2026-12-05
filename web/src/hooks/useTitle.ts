import { useEffect } from 'react';

/** Sets document.title to "<title> · Nestly". */
export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} · Nestly` : 'Nestly';
  }, [title]);
}
