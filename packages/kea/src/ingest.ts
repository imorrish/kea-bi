/**
 * Ingest: CSV files → zstd Parquet lake files via bun-polars streaming.
 * Mirrors the Kea (CosmKiwi) ELT contract: schema inferred from the CSV
 * header, data streamed straight to Parquet without materialising JS rows.
 */
import { statSync } from "node:fs";
import { LazyFrame } from "@cosmkiwi/bun-polars";

export interface SchemaFieldInfo {
	name: string;
	dtype: string;
}

export interface IngestResult {
	schema: SchemaFieldInfo[];
	rowCount: number;
	bytes: number;
}

/**
 * Streams a CSV file into a Parquet file (zstd compression).
 *
 * Pass order matters: we COUNT first, then infer the schema over every row,
 * then sink with the same window. Polars' default CSV schema inference only
 * samples the first ~100 data rows — a column of `0`s followed later by
 * `0.1847` gets inferred as i64 and the sink then dies mid-file. COUNT(*)
 * never touches column types, so it is always safe to run first.
 */
export function csvToParquet(csvPath: string, parquetPath: string): IngestResult {
	// Native inference scratch space is ~24 bytes per row of the window, so cap
	// it to keep memory bounded on huge files (1M rows ≈ 24 MB).
	const MAX_INFER_ROWS = 1_000_000;

	// 1. Row count.
	let rowCount = 0;
	{
		using countScan = LazyFrame.scanCsv(csvPath);
		using countQ = countScan.sql("SELECT COUNT(*) AS n FROM t", { t: countScan });
		using countDf = countQ.collect({ engine: "in-memory" });
		rowCount = Number(countDf.row(0).n ?? 0);
	}
	const inferSchemaLength = Math.max(1, Math.min(rowCount, MAX_INFER_ROWS));

	// 2. Schema — inferred over the full file (capped), no partial-sample surprises.
	const schema: SchemaFieldInfo[] = [];
	{
		using schemaScan = LazyFrame.scanCsv(csvPath, { inferSchemaLength });
		for (const field of schemaScan.schemaFields) {
			schema.push({ name: field.name, dtype: field.dtype });
		}
	}
	if (schema.length === 0) throw new Error(`CSV has no columns: ${csvPath}`);

	// 3. Stream CSV → Parquet with the identical inference window, so the sink
	//    can never disagree with the schema we reported.
	{
		using csvScan = LazyFrame.scanCsv(csvPath, { inferSchemaLength });
		csvScan.sinkParquet(parquetPath, { compression: "zstd" });
	}

	return { schema, rowCount, bytes: statSync(parquetPath).size };
}