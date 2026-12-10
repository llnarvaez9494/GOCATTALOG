import { inchesToCm, type ProductDimensions } from '@gocattalog/domain';

/**
 * Dibujo técnico con cotas, generado a partir de las medidas guardadas (no es un plano del
 * fabricante: es una vista esquemática frontal y lateral con ancho, fondo, alto y, si existe,
 * el rango de altura de asiento). Siempre coincide con la tabla de especificaciones.
 */
export interface TechnicalDrawingProps {
  dimensions: ProductDimensions;
  labels: {
    front: string;
    side: string;
    width: string;
    depth: string;
    height: string;
    seat: string;
  };
  className?: string;
}

const fmt = (min: number, max: number) =>
  min === max
    ? `${String(min)}" · ${String(inchesToCm(min))} cm`
    : `${String(min)}–${String(max)}" · ${String(inchesToCm(min))}–${String(inchesToCm(max))} cm`;

/** Cota horizontal: línea con flechas y texto centrado. */
function HDim({ x1, x2, y, text }: { x1: number; x2: number; y: number; text: string }) {
  return (
    <g data-testid="dimension-line">
      <line
        x1={x1}
        y1={y}
        x2={x2}
        y2={y}
        className="stroke-current"
        markerStart="url(#arrow)"
        markerEnd="url(#arrow)"
      />
      <line x1={x1} y1={y - 8} x2={x1} y2={y + 8} className="stroke-current" />
      <line x1={x2} y1={y - 8} x2={x2} y2={y + 8} className="stroke-current" />
      <text x={(x1 + x2) / 2} y={y - 8} textAnchor="middle" className="fill-current text-[11px]">
        {text}
      </text>
    </g>
  );
}

/** Cota vertical. */
function VDim({
  x,
  y1,
  y2,
  text,
  left = false,
}: {
  x: number;
  y1: number;
  y2: number;
  text: string;
  left?: boolean;
}) {
  // Texto girado a lo largo de la cota: no se sale del dibujo aunque el rango sea largo.
  const tx = left ? x - 10 : x + 10;
  const ty = (y1 + y2) / 2;
  return (
    <g data-testid="dimension-line">
      <line
        x1={x}
        y1={y1}
        x2={x}
        y2={y2}
        className="stroke-current"
        markerStart="url(#arrow)"
        markerEnd="url(#arrow)"
      />
      <line x1={x - 8} y1={y1} x2={x + 8} y2={y1} className="stroke-current" />
      <line x1={x - 8} y1={y2} x2={x + 8} y2={y2} className="stroke-current" />
      <text
        x={tx}
        y={ty}
        transform={`rotate(-90 ${String(tx)} ${String(ty)})`}
        textAnchor="middle"
        dominantBaseline={left ? 'auto' : 'hanging'}
        className="fill-current text-[11px]"
      >
        {text}
      </text>
    </g>
  );
}

export function TechnicalDrawing({ dimensions, labels, className }: TechnicalDrawingProps) {
  const { widthIn, depthIn, heightIn, seatHeightIn } = dimensions;
  // Escala común para las dos vistas (px por pulgada), cabe en 640×300.
  const maxH = heightIn.max;
  const scale = Math.min(200 / maxH, 230 / Math.max(widthIn, depthIn));
  const W = widthIn * scale;
  const D = depthIn * scale;
  const H = maxH * scale;
  const Hmin = heightIn.min * scale;
  const base = 250;
  const frontX = 90;
  const sideX = 420;

  return (
    <svg
      viewBox="0 0 700 320"
      role="img"
      aria-label={`${labels.width} ${fmt(widthIn, widthIn)}, ${labels.depth} ${fmt(depthIn, depthIn)}, ${labels.height} ${fmt(heightIn.min, heightIn.max)}`}
      className={className}
      data-testid="technical-drawing"
      fill="none"
      strokeWidth={1.25}
    >
      <defs>
        <marker
          id="arrow"
          viewBox="0 0 10 10"
          refX="5"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L10,5 L0,10 z" className="fill-current" />
        </marker>
      </defs>

      {/* Vista frontal: ancho × alto */}
      <text
        x={frontX + W / 2}
        y={20}
        textAnchor="middle"
        className="fill-current text-[12px] font-semibold"
      >
        {labels.front}
      </text>
      <rect x={frontX} y={base - H} width={W} height={H} className="stroke-current" />
      {Hmin < H ? (
        <line
          x1={frontX}
          y1={base - Hmin}
          x2={frontX + W}
          y2={base - Hmin}
          className="stroke-current opacity-50"
          strokeDasharray="6 4"
        />
      ) : null}
      {seatHeightIn ? (
        <line
          x1={frontX}
          y1={base - seatHeightIn.max * scale}
          x2={frontX + W}
          y2={base - seatHeightIn.max * scale}
          className="stroke-current opacity-70"
          strokeDasharray="2 3"
        />
      ) : null}
      <line
        x1={frontX - 20}
        y1={base}
        x2={frontX + W + 20}
        y2={base}
        className="stroke-current opacity-40"
      />
      <HDim
        x1={frontX}
        x2={frontX + W}
        y={base + 30}
        text={`${labels.width} ${fmt(widthIn, widthIn)}`}
      />
      <VDim
        x={frontX - 30}
        y1={base - H}
        y2={base}
        left
        text={`${labels.height} ${fmt(heightIn.min, heightIn.max)}`}
      />

      {/* Vista lateral: fondo × alto (+ altura de asiento) */}
      <text
        x={sideX + D / 2}
        y={20}
        textAnchor="middle"
        className="fill-current text-[12px] font-semibold"
      >
        {labels.side}
      </text>
      <rect x={sideX} y={base - H} width={D} height={H} className="stroke-current" />
      <line
        x1={sideX - 20}
        y1={base}
        x2={sideX + D + 20}
        y2={base}
        className="stroke-current opacity-40"
      />
      <HDim
        x1={sideX}
        x2={sideX + D}
        y={base + 30}
        text={`${labels.depth} ${fmt(depthIn, depthIn)}`}
      />
      {seatHeightIn ? (
        <VDim
          x={sideX + D + 30}
          y1={base - seatHeightIn.max * scale}
          y2={base}
          text={`${labels.seat} ${fmt(seatHeightIn.min, seatHeightIn.max)}`}
        />
      ) : null}
    </svg>
  );
}
