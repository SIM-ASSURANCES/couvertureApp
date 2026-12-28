import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

export interface SignaturePadHandle {
  clear(): void;
  toDataURL(): string | null;
  isEmpty(): boolean;
}

interface Props {
  label?: string;
  height?: number;
  onChange?: (empty: boolean) => void;
}

/**
 * Capture de signature manuscrite au doigt/souris via Pointer Events (unifie
 * tactile et souris, pas besoin de gérer touch/mouse séparément).
 */
const SignaturePad = forwardRef<SignaturePadHandle, Props>(function SignaturePad(
  { label = "Signature", height = 160, onChange },
  ref
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [empty, setEmpty] = useState(true);

  function context() {
    return canvasRef.current?.getContext("2d") ?? null;
  }

  // Correctif iPhone (2026-12-28) : Safari iOS émet un événement `resize` à
  // chaque repli/dépli de la barre d'adresse (simple défilement), et réaffecter
  // canvas.width EFFACE le dessin, même à taille identique. La signature
  // disparaissait donc à l'écran alors que le pavé la croyait encore présente
  // (envoi d'une signature vide). On ne redimensionne plus que si la taille
  // change réellement (rotation, fenêtre), en recopiant le dessin existant.
  function resizeCanvas() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const largeur = Math.round(rect.width * ratio);
    const hauteur = Math.round(rect.height * ratio);
    if (largeur === 0 || hauteur === 0) return;
    if (canvas.width === largeur && canvas.height === hauteur) return;

    let copie: HTMLCanvasElement | null = null;
    if (canvas.width > 0 && canvas.height > 0) {
      copie = document.createElement("canvas");
      copie.width = canvas.width;
      copie.height = canvas.height;
      copie.getContext("2d")?.drawImage(canvas, 0, 0);
    }

    canvas.width = largeur;
    canvas.height = hauteur;
    const ctx = context();
    if (ctx) {
      if (copie) ctx.drawImage(copie, 0, 0, largeur, hauteur);
      ctx.scale(ratio, ratio);
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#0f1b2d";
    }
    if (copie) {
      // Libère tout de suite la mémoire du canvas temporaire (Safari iOS
      // plafonne la mémoire totale des canvas d'une page).
      copie.width = 0;
      copie.height = 0;
    }
  }

  useEffect(() => {
    resizeCanvas();
    window.addEventListener("resize", resizeCanvas);
    return () => window.removeEventListener("resize", resizeCanvas);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    onChange?.(empty);
  }, [empty, onChange]);

  function pointFromEvent(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    canvasRef.current?.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastPointRef.current = pointFromEvent(e);
  }

  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const ctx = context();
    const point = pointFromEvent(e);
    const last = lastPointRef.current;
    if (ctx && last) {
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
    }
    lastPointRef.current = point;
    setEmpty(false);
  }

  function end() {
    drawingRef.current = false;
    lastPointRef.current = null;
  }

  function clear() {
    const canvas = canvasRef.current;
    const ctx = context();
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setEmpty(true);
  }

  useImperativeHandle(ref, () => ({
    clear,
    isEmpty: () => empty,
    toDataURL: () => (empty ? null : canvasRef.current?.toDataURL("image/png") ?? null),
  }));

  return (
    <div className="field">
      <label className="label">{label} <span className="req">*</span></label>
      <canvas
        ref={canvasRef}
        style={{
          width: "100%",
          height,
          border: "1.5px solid var(--border, #e5e7eb)",
          borderRadius: 8,
          touchAction: "none",
          background: "#fff",
          cursor: "crosshair",
        }}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
        onPointerCancel={end}
      />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
        <span className="muted" style={{ fontSize: 12 }}>Signez avec le doigt ou la souris.</span>
        <button type="button" className="btn btn-ghost" style={{ padding: "5px 10px", fontSize: 12 }} onClick={clear}>
          Effacer
        </button>
      </div>
    </div>
  );
});

export default SignaturePad;
