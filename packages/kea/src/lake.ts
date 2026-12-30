/**
 * Lake queries against Parquet files via bun-polars lazy scans.
 * All row materialisation goes through Polars SQL with bind params; nothing
 * is ever interpolated from user input except validated identifiers.
 */
import { LazyFrame, type DataFrame } from "@cosmkiwi/bun-polars";
import { assertIdentifier, clampLimit, quoteLiteral } from "./sql";

export interface RowQueryOptions {
	limit?: number;
	offset?: number;
	sortBy?: string;
	sortDir?: "asc" | "desc";
	/** Case-insensitive substring match across every column. */
	search?: string;
}

export interface RowQueryResult {
	rows: Record<string, unknown>[];
	/** Total rows in the lake file (ignores search filters). */
	rowCount: number;
	/** Rows matching the active search filter (equals rowCount when no filter). */
	matchCount: number;
	columns: string[];
	limit: number;
	offset: number;
}

export function openParquet(parquetPath: string): LazyFrame {
	return LazyFrame.scanParquet(parquetPath);
}

export function lakeColumns(parquetPath: string): string[] {
	using lf = openParquet(parquetPath);
	return [...lf.columns];
}

/** Paginated row page + total row count for a lake file. */
export function queryRows(parquetPath: string, opts: RowQueryOptions = {}): RowQueryResult {
	using lf = openParquet(parquetPath);
	const columns = [...lf.columns];

	// Search: ILIKE across every column, bound as a parameter.
	const params: string[] = [];
	const conds: string[] = [];
	if (opts.search && opts.search.trim()) {
		params.push(opts.search.trim());
		for (const col of columns) {
			conds.push(`CAST(${assertIdentifier(col)} AS VARCHAR) ILIKE '%' || $${params.length} || '%'`);
		}
	}
	const where = conds.length > 0 ? `WHERE ${conds.join(" OR ")}` : "";

	// Totals: unfiltered row count (stable pagination) + filtered match count.
	let rowCount = 0;
	let matchCount = 0;
	{
		using q = lf.sql("SELECT COUNT(*) AS n FROM t", { t: lf });
		using df = q.collect({ engine: "in-memory" });
		rowCount = Number(df.row(0).n ?? 0);
		matchCount = rowCount;
	}
	if (where) {
		using q = lf.sql(`SELECT COUNT(*) AS n FROM t ${where}`, { t: lf }, { params });
		using df = q.collect({ engine: "in-memory" });
		matchCount = Number(df.row(0).n ?? 0);
	}

	let order = "";
	if (opts.sortBy && columns.includes(assertIdentifier(opts.sortBy))) {
		const dir = opts.sortDir === "desc" ? "DESC" : "ASC";
		order = `ORDER BY ${assertIdentifier(opts.sortBy)} ${dir}`;
	}

	const limit = clampLimit(opts.limit, 50, 1000);
	const offset = Math.max(0, Math.floor(opts.offset ?? 0));
	const sql = `SELECT * FROM t ${where} ${order} LIMIT ${limit} OFFSET ${offset}`.replace(/\s+/g, " ").trim();

	using pageQ = lf.sql(sql, { t: lf }, params.length > 0 ? { params } : undefined);
	using pageDf = pageQ.collect();
	const rows = pageDf.toRows();

	return { rows, rowCount, matchCount, columns, limit, offset };
}

export interface DistinctValue {
	value: string;
	count: number;
}

/** Distinct values (stringified) for a column, ordered, capped. */
export function distinctValues(parquetPath: string, column: string, limit = 200): DistinctValue[] {
	const col = assertIdentifier(column);
	using lf = openParquet(parquetPath);
	if (!lf.columns.includes(col)) throw new Error(`Unknown column: ${column}`);
	const safeLimit = clampLimit(limit, 200, 5000);
	using q = lf.sql(
		`SELECT CAST(${col} AS VARCHAR) AS value, COUNT(*) AS n FROM t GROUP BY value ORDER BY value LIMIT ${safeLimit}`,
		{ t: lf },
	);
	using df = q.collect();
	return df.toRows().map((r) => ({ value: String(r.value ?? ""), count: Number(r.n ?? 0) }));
}

/** Column name → dtype map for a lake file. */
export function lakeSchema(parquetPath: string): Record<string, string> {
	using lf = openParquet(parquetPath);
	return { ...lf.schema };
}

export type { DataFrame };