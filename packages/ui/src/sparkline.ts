import { html, nothing } from "./html.ts";
import type { Html } from "./html.ts";

/** The words of a sparkline's text alternative, from the caller's locale. */
export interface SparklineText {
  // Each holds `{first}` and `{latest}`.
  readonly rising: string;
  readonly steady: string;
  readonly falling: string;
  // A series of one value; holds `{latest}`.
  readonly single: string;
  // No value at all.
  readonly empty: string;
}

export interface SparklineProps {
  // Oldest first. Values that are not finite numbers are left out.
  readonly values: readonly number[];
  readonly text: SparklineText;
  // How a value is written in the text alternative.
  readonly format?: (value: number) => string;
  // A fixed scale, so lines in different rows can be compared; the series' own range otherwise.
  readonly scale?: { readonly min: number; readonly max: number };
  // A change from the first value to the latest no larger than this reads as steady.
  readonly steadyWithin?: number;
  readonly width?: number;
  readonly height?: number;
  // How strongly the line is drawn: `strong` and `normal` in gold, `quiet` in grey.
  readonly tone?: "strong" | "normal" | "quiet";
  // Drawn to fill whatever box the page gives it: the line stretches across while its stroke
  // and the end dot keep their size and shape.
  readonly fit?: boolean;
}

export type Trend = "rising" | "steady" | "falling";

const INSET = 2;

// A drawing size: whole pixels, room for the dot, and the default when it is not a number.
const size = (value: number | undefined, fallback: number): number =>
  Math.max(2 * INSET + 1, Math.round(Number.isFinite(value) ? (value ?? fallback) : fallback));

const coordinate = (value: number): string => String(Math.round(value * 10) / 10);

function fill(template: string, first: string, latest: string): string {
  return template.replaceAll(/\{(first|latest)\}/gu, (_, name: string) =>
    name === "first" ? first : latest,
  );
}

/** Whether the series rose, held or fell from its first value to its latest. */
export function trendOf(first: number, latest: number, steadyWithin = 0): Trend {
  const change = latest - first;
  if (Math.abs(change) <= steadyWithin) return "steady";
  return change > 0 ? "rising" : "falling";
}

/** The sentence that stands in for the line: its trend, with its first and latest values. */
export function sparklineLabel(props: SparklineProps): string {
  const values = props.values.filter(Number.isFinite);
  const format = props.format ?? String;
  const first = values[0];
  const latest = values.at(-1);
  if (first === undefined || latest === undefined) return props.text.empty;
  if (values.length === 1) return fill(props.text.single, format(first), format(latest));
  const trend = trendOf(first, latest, props.steadyWithin);
  return fill(props.text[trend], format(first), format(latest));
}

function bounds(values: readonly number[], scale: SparklineProps["scale"]) {
  if (
    scale !== undefined &&
    Number.isFinite(scale.min) &&
    Number.isFinite(scale.max) &&
    scale.min < scale.max
  ) {
    return scale;
  }
  return { min: Math.min(...values), max: Math.max(...values) };
}

/**
 * A small line of a numeric series, drawn as inline SVG on the server with no script. The latest
 * value carries a dot. The SVG is an image whose name is a sentence stating the trend in words,
 * so the line is never the only place its meaning lives. An empty series renders that sentence
 * alone.
 */
export function sparkline(props: SparklineProps): Html {
  const values = props.values.filter(Number.isFinite);
  const label = sparklineLabel(props);
  if (values.length === 0) return html`<span class="sparkline sparkline-empty">${label}</span>`;
  const width = size(props.width, 96);
  const height = size(props.height, 24);
  const { min, max } = bounds(values, props.scale);
  const span = max - min;
  const x = (index: number) =>
    values.length === 1
      ? width - INSET
      : INSET + (index * (width - 2 * INSET)) / (values.length - 1);
  const y = (value: number) => {
    if (span === 0) return height / 2;
    const unit = (Math.min(max, Math.max(min, value)) - min) / span;
    return INSET + (1 - unit) * (height - 2 * INSET);
  };
  const points = values.map((value, index) => `${coordinate(x(index))},${coordinate(y(value))}`);
  const last = values.length - 1;
  const fit = props.fit === true;
  const stroke = fit ? html` vector-effect="non-scaling-stroke"` : nothing;
  const line =
    values.length > 1
      ? html`<polyline
          class="spark-line"
          points="${points.join(" ")}"
          pathLength="1"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linejoin="round"
          stroke-linecap="round"
          ${stroke}
        />`
      : nothing;
  const endX = coordinate(x(last));
  const endY = coordinate(y(values[last] ?? 0));
  // A circle would stretch with the line; a round cap on a stroke of no length stays a dot.
  const end = fit
    ? html`<path
        d="M${endX} ${endY}h0"
        class="spark-end"
        stroke="currentColor"
        stroke-width="8"
        stroke-linecap="round"
        vector-effect="non-scaling-stroke"
      />`
    : html`<circle cx="${endX}" cy="${endY}" r="4" class="spark-end" fill="currentColor" />`;
  const kind = `sparkline-${props.tone ?? "normal"}${fit ? " sparkline-fit" : ""}`;
  return html`<span class="sparkline ${kind}"
    ><svg
      viewBox="0 0 ${String(width)} ${String(height)}"
      width="${String(width)}"
      height="${String(height)}"
      ${fit ? html` preserveAspectRatio="none"` : nothing}
      role="img"
      aria-label="${label}"
      focusable="false"
    >
      <title>${label}</title>
      ${line}${end}
    </svg></span
  >`;
}
