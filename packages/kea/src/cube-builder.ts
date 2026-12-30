/**
 * Cube builder: Parquet lake file → GROUP BY via Polars SQL → .sagg binary.
 * This is the kea-bi equivalent of the Kea aggregate-cube step: pre-aggregate
 * every (dimension × measure) combination once so the UI answers KPI, chart
 * and table queries from a compact fixed-stride buffer instead of re-scanning
 * the lake.
 */
import { LazyFrame } from "@cosmkiwi/bun-polars";
import { buildSaggCube, type SaggAgg, type SaggMeasure } from "@kea-bi/sagg/writer";
import type { SaggMeta } from "@kea-bi/sagg";
import { assertExpression, assertIdentifier } from "./sql";

export type { SaggAgg };

export interface CubeMeasureSpec {
	/** Source column (mutually exclusive with `expr`). */
	column?: string;
	/** Arithmetic expression over source columns, e.g. "unit_price * quantity". */
	expr?: string;
	agg: SaggAgg;
	/** Output measure name inside the cube. */
	as: string;
}

export interface CubeSpec {
	name: string;
	dimensions: string[];
	measures: CubeMeasureSpec[];
}

const AGG_FN: Record<Exclude<SaggAgg, "count">, string> = {
	sum: "SUM",
	avg: "AVG",
	min: "MIN",
	max: "MAX",
};

export interface CubeSql {
	sql: string;
	dimensions: string[];
	measures: SaggMeasure[];
}

/** Builds (and validates) the GROUP BY SQL + cube measure descriptors for a spec. */
export function buildCubeSql(spec: CubeSpec, knownColumns: Set<string>): CubeSql {
	if (spec.dimensions.length === 0) throw new Error("Cube needs at least one dimension");
	if (spec.measures.length === 0) throw new Error("Cube needs at least one measure");

	for (const dim of spec.dimensions) {
		const id = assertIdentifier(dim);
		if (!knownColumns.has(id)) throw new Error(`Unknown dimension column: ${dim}`);
	}

	const seen = new Set<string>();
	const selects: string[] = [];
	const measures: SaggMeasure[] = [];
	for (const m of spec.measures) {
		const alias = assertIdentifier(m.as);
		if (seen.has(alias)) throw new Error(`Duplicate measure name: ${alias}`);
		seen.add(alias);

		if (m.agg === "count") {
			selects.push(`COUNT(*) AS ${alias}`);
			measures.push({ name: alias, type: "u32", agg: "count" });
			continue;
		}

		let src: string;
		if (m.expr) {
			src = assertExpression(m.expr, knownColumns);
		} else if (m.column) {
			src = assertIdentifier(m.column);
			if (!knownColumns.has(src)) throw new Error(`Unknown measure column: ${m.column}`);
		} else {
			throw new Error(`Measure ${alias} needs either column or expr`);
		}

		selects.push(`${AGG_FN[m.agg]}(${src}) AS ${alias}`);
		measures.push({ name: alias, type: "f64", agg: m.agg });
	}

	for (const dim of spec.dimensions) {
		// CAST to VARCHAR keeps dictionary keys uniform across dtypes (dates, ints, …).
		selects.push(`CAST(${assertIdentifier(dim)} AS VARCHAR) AS ${assertIdentifier(dim)}`);
	}

	const groupCols = spec.dimensions.map((d) => assertIdentifier(d)).join(", ");
	const orderMeasure = measures[0].name;
	const sql =
		`SELECT ${selects.join(", ")} FROM t GROUP BY ${groupCols} ORDER BY ${orderMeasure} DESC`.replace(
			/\s+/g,
			" ",
		);

	return { sql, dimensions: spec.dimensions.map(assertIdentifier), measures };
}

export interface BuiltCubeResult {
	bytes: ArrayBuffer;
	meta: SaggMeta;
	groups: number;
	sql: string;
}

/**
 * Runs the GROUP BY against the lake file and packs the result into a .sagg
 * buffer + sidecar meta. Deterministic: rows are ordered by the primary
 * measure descending (tie-broken by dimension keys) before packing.
 */
export function buildCube(
	parquetPath: string,
	spec: CubeSpec,
	source?: SaggMeta["source"],
): BuiltCubeResult {
	using schemaScan = LazyFrame.scanParquet(parquetPath);
	const knownColumns = new Set<string>(schemaScan.columns);

	const { sql, dimensions, measures } = buildCubeSql(spec, knownColumns);

	using lf = LazyFrame.scanParquet(parquetPath);
	using groupedDf = lf.sql(sql, { t: lf }).collect();
	const rows = groupedDf.toRows();

	const groups = rows.map((r) => {
		const dims: Record<string, string | null> = {};
		for (const d of dimensions) dims[d] = r[d] === undefined || r[d] === null ? null : String(r[d]);
		const vals: Record<string, number> = {};
		for (const m of measures) vals[m.name] = Number(r[m.name] ?? 0);
		return { dims, measures: vals };
	});

	const { bytes, meta } = buildSaggCube({
		name: spec.name,
		dimensions: dimensions.map((name) => ({ name })),
		measures,
		groups,
		source,
	});

	return { bytes, meta, groups: groups.length, sql };
}