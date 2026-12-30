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
 * Three lazy passes over the CSV: header schema, row count, then the sink.
 */
export function csvToParquet(csvPath: string, parquetPath: string): IngestResult {
	// 1. Schema — lazy header inspection, no data rows read.
	const schema: SchemaFieldInfo[] = [];
	{
		using schemaScan = LazyFrame.scanCsv(csvPath);
		for (const field of schemaScan.schemaFields) {
			schema.push({ name: field.name, dtype: field.dtype });
		}
	}
	if (schema.length === 0) throw new Error(`CSV has no columns: ${csvPath}`);

	// 2. Row count.
	let rowCount = 0;
	{
		using countScan = LazyFrame.scanCsv(csvPath);
		using countQ = countScan.sql("SELECT COUNT(*) AS n FROM t", { t: countScan });
		using countDf = countQ.collect({ engine: "in-memory" });
		rowCount = Number(countDf.row(0).n ?? 0);
	}

	// 3. Stream CSV → Parquet.
	{
		using csvScan = LazyFrame.scanCsv(csvPath);
		csvScan.sinkParquet(parquetPath, { compression: "zstd" });
	}

	return { schema, rowCount, bytes: statSync(parquetPath).size };
}