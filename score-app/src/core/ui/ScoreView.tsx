import { useEffect, useRef, useState } from 'react';
import { Renderer } from 'vexflow';
import type { Score } from '../model/types';
import { drawEngraved, scoreToVexFlow } from '../engraving/scoreToVexFlow';

interface ScoreViewProps {
  score: Score;
}

/**
 * Draws the score into an SVG. VexFlow objects are rebuilt inside the effect on
 * every change and dropped afterwards; React state only ever holds the JSON.
 */
export function ScoreView({ score }: ScoreViewProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) setWidth(Math.floor(w));
    });
    ro.observe(frame);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const host = canvasRef.current;
    if (!host || width < 320) return;
    host.replaceChildren();
    try {
      const engraved = scoreToVexFlow(score, { width });
      const renderer = new Renderer(host, Renderer.Backends.SVG);
      renderer.resize(engraved.width, engraved.height);
      drawEngraved(engraved, renderer.getContext());
      setError(null);
    } catch (e) {
      host.replaceChildren();
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [score, width]);

  return (
    <div ref={frameRef} className="score-frame">
      {error && (
        <div className="score-error" role="alert">
          Couldn&apos;t draw the score: {error}
        </div>
      )}
      <div ref={canvasRef} className="score-canvas" aria-label={`Score: ${score.title}`} role="img" />
    </div>
  );
}
