import { useEffect, useRef, useState } from 'react';

interface ResultThumbnailProps {
  readonly buffer: ArrayBuffer;
  readonly label: string;
  readonly onOpen: () => void;
}

const THUMB_CSS_WIDTH = 104;

/** Design 5 (v5.9): a real picture of page 1 of the result, instead of a 📄 emoji. Tap to preview. */
export function ResultThumbnail({ buffer, label, onOpen }: ResultThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const run = { live: true };
    void (async () => {
      try {
        const { openLocalPdfJsDocument } = await import('@core/rendering/pdfjsLoader');
        const doc = await openLocalPdfJsDocument(new Uint8Array(buffer));
        try {
          const page = await doc.getPage(1);
          const base = page.getViewport({ scale: 1 });
          const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
          const scale = (THUMB_CSS_WIDTH * dpr) / base.width;
          const viewport = page.getViewport({ scale });
          const canvas = canvasRef.current;
          const ctx = canvas?.getContext('2d');
          if (!run.live || canvas === null || ctx === null || ctx === undefined) return;
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          await page.render({ canvasContext: ctx, viewport }).promise;
          page.cleanup();
        } finally {
          await doc.destroy();
        }
      } catch {
        if (run.live) setFailed(true);
      }
    })();
    return () => {
      run.live = false;
    };
  }, [buffer]);

  if (failed) return <span className="result-hero-thumb" aria-hidden="true">📄</span>;
  return (
    <button type="button" className="result-thumb" onClick={onOpen} aria-label={label} title={label}>
      <canvas ref={canvasRef} style={{ inlineSize: `${String(THUMB_CSS_WIDTH)}px` }} />
    </button>
  );
}
