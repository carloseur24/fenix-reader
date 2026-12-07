import { useEffect, useState } from 'react';
import { getPdfFit, loadPdfFit, subscribePdfFit, type PdfFit } from './fit';

/**
 * React view of the shared PDF fit store. The synchronous snapshot gives the
 * first paint the right values; the load covers a direct reader URL where the
 * panel may not have read IndexedDB yet.
 */
export function usePdfFit(): PdfFit | null {
  const [fit, setFit] = useState<PdfFit | null>(() => getPdfFit());

  useEffect(() => {
    let alive = true;
    const unsubscribe = subscribePdfFit((next) => {
      if (alive) setFit(next);
    });
    void loadPdfFit().then((next) => {
      if (alive) setFit(next);
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  return fit;
}
