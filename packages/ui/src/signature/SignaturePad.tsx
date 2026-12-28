/**
 * A place to draw a signature — FR-118, UI-07.
 *
 * A canvas, a way to start again, and a sentence for anybody who cannot use it. It hands its
 * owner a PNG of what was drawn, cropped to the ink (see `pad.ts`), each time a stroke ends, and
 * `undefined` when it is cleared. It knows nothing about documents, pages or tools: what to do
 * with a picture of a signature is the island's business.
 *
 * ## Why it is shared rather than Sign's
 *
 * Because none of it names the operation, which is the test the catalogue applies (D-16), and
 * because the alternative is a canvas-and-pointer component written inside an island, where
 * nothing tests it and the next tool that needs initials or a drawn mark copies it.
 *
 * ## Pointer events, captured
 *
 * One event model for mouse, pen and finger. The pointer is captured on the way down, so a
 * stroke that leaves the pad and comes back is still one stroke rather than a line that jumps,
 * and `touch-action: none` on the canvas stops a finger's stroke being read as a scroll — the
 * failure every signature pad on a phone has until it is fixed.
 *
 * ## UI-07
 *
 * A canvas cannot be operated from a keyboard and cannot be read by a screen reader, and no
 * amount of ARIA changes that. So the pad says what it is (`role="img"` and a name), the clear
 * button is a real button, and the sentence under it names the two other ways to sign — typing,
 * and a picture — which the island offers beside it. The requirement is met by the alternatives
 * existing and being said, not by pretending the canvas is accessible.
 */

import { useEffect, useRef } from 'preact/hooks';
import type { JSX } from 'preact';

import { useText } from '../catalogue.js';
import { canvasPointOf, inkBoundsOf, withMargin } from './pad.js';

export interface SignaturePadProps {
  /** A PNG of the signature, cropped to its ink, or `undefined` once the pad is cleared. */
  readonly onChange: (signature: Blob | undefined) => void;
  readonly disabled?: boolean;
}

/**
 * The drawing resolution. Interface granularity rather than a limit: wide enough that a signature
 * drawn on a desktop survives being printed at a few centimetres, and three to one because that
 * is the shape of a signature line.
 */
const CANVAS_WIDTH = 900;
const CANVAS_HEIGHT = 300;
/** Stroke width in canvas pixels: about a fine pen's at the size the pad is usually shown. */
const STROKE = 4;
/** Clear space kept round the ink when it is cropped, so the stroke ends are not clipped. */
const MARGIN = STROKE * 2;
/** Near-black, so a signature reads as ink on any page rather than as a printed line. */
const INK = '#14213d'; // config-exempt: the pen's colour, not a setting

export function SignaturePad({ onChange, disabled = false }: SignaturePadProps): JSX.Element {
  const t = useText();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  // The pen, set once the canvas exists.
  useEffect(() => {
    const context = canvasRef.current?.getContext('2d');
    if (context === null || context === undefined) return;
    context.lineWidth = STROKE;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = INK;
  }, []);

  const pointOf = (event: PointerEvent): { readonly x: number; readonly y: number } | undefined => {
    const canvas = canvasRef.current;
    if (canvas === null) return undefined;
    return canvasPointOf({ x: event.clientX, y: event.clientY }, canvas.getBoundingClientRect(), {
      width: canvas.width,
      height: canvas.height,
    });
  };

  /** The drawing so far, cropped to its ink and handed over as a PNG. */
  const publish = (): void => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (canvas === null || canvas === undefined || context === null || context === undefined) return;

    const ink = inkBoundsOf(
      context.getImageData(0, 0, canvas.width, canvas.height).data,
      canvas.width,
      canvas.height,
    );
    if (ink === undefined) {
      onChange(undefined);
      return;
    }

    const crop = withMargin(ink, MARGIN, canvas);
    const cropped = document.createElement('canvas');
    cropped.width = crop.width;
    cropped.height = crop.height;
    cropped
      .getContext('2d')
      ?.drawImage(canvas, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
    cropped.toBlob((blob) => onChange(blob ?? undefined), 'image/png');
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (disabled) return;
    const point = pointOf(event);
    const context = canvasRef.current?.getContext('2d');
    if (point === undefined || context === null || context === undefined) return;
    canvasRef.current?.setPointerCapture(event.pointerId);
    drawing.current = true;
    context.beginPath();
    context.moveTo(point.x, point.y);
    // A dot, for a tap: a stroke of no length draws nothing otherwise.
    context.lineTo(point.x + 0.01, point.y);
    context.stroke();
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!drawing.current) return;
    const point = pointOf(event);
    const context = canvasRef.current?.getContext('2d');
    if (point === undefined || context === null || context === undefined) return;
    context.lineTo(point.x, point.y);
    context.stroke();
  };

  const onPointerUp = (): void => {
    if (!drawing.current) return;
    drawing.current = false;
    publish();
  };

  const clear = (): void => {
    const canvas = canvasRef.current;
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    onChange(undefined);
  };

  return (
    <div class="mp-signature">
      <canvas
        ref={canvasRef}
        class="mp-signature__pad"
        width={CANVAS_WIDTH}
        height={CANVAS_HEIGHT}
        role="img"
        aria-label={t('signature-pad.label')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      />
      <p class="mp-signature__hint">{t('signature-pad.hint')}</p>
      <button type="button" class="mp-button" onClick={clear} disabled={disabled}>
        {t('signature-pad.clear')}
      </button>
      <p class="mp-overlay__note">{t('signature-pad.alternative')}</p>
    </div>
  );
}
