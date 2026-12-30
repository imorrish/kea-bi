import type { CubeGroupRow } from "@kea-bi/sagg";
import { fmtCompact, fmtFull, fmtPct } from "../lib/format";

interface BarChartProps {
	rows: CubeGroupRow[];
	measure: string;
	labelOf?: (row: CubeGroupRow) => string;
}

/**
 * Dependency-free horizontal bar chart over .sagg group rows: one bar per
 * bucket, width proportional to the selected measure, share-of-total labels.
 */
export function BarChart({ rows, measure, labelOf }: BarChartProps) {
	if (rows.length === 0) {
		return <p className="empty">No groups match the current filters.</p>;
	}
	const max = Math.max(...rows.map((r) => r.values[measure] ?? 0), 1);

	return (
		<div className="chart" role="img" aria-label={`Bar chart of ${measure} by group`}>
			{rows.map((row) => {
				const value = row.values[measure] ?? 0;
				const pct = max > 0 ? (value / max) * 100 : 0;
				return (
					<div className="chart-row" key={row.key}>
						<div className="chart-label" title={row.label}>
							{labelOf ? labelOf(row) : row.label}
						</div>
						<div className="chart-track">
							<div className="chart-bar" style={{ width: `${Math.max(pct, 0.5)}%` }} />
						</div>
						<div className="chart-value" title={fmtFull(value)}>
							{fmtCompact(value)}
							<span className="chart-share">{fmtPct(row.sharePct)}</span>
						</div>
					</div>
				);
			})}
		</div>
	);
}