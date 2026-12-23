import { useEffect, useRef, useState } from 'react';
import type { DocumentId, PageReference } from '@core/types';

interface FileThumbProps {
  readonly documentId: DocumentId;
  readonly renderPage: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
}

/** A small picture of the first page, so that people see which file they opened. */
export function FileThumb({ documentId, renderPage }: FileThumbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setReady(false);
    void renderPage({ documentId, sourcePageIndex: 0, rotation: 0 }, controller.signal)
      .then((bitmap) => {
        const canvas = canvasRef.current;
        if (!controller.signal.aborted && canvas !== null) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
          setReady(true);
        }
        bitmap.close();
      })
      .catch(() => { /* locked or damaged: the empty sheet stays */ });
    return () => { controller.abort(); };
  }, [documentId, renderPage]);
  return <span className="file-thumb" data-ready={ready} aria-hidden="true"><canvas ref={canvasRef} /></span>;
}
