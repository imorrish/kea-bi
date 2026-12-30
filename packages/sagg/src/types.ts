/**
 * .sagg — CosmKiwi-style binary aggregate cube format (generalized, v1).
 *
 * Binary layout (little-endian throughout):
 *
 *   Header (16 bytes):
 *     0..4   magic "SAGG" (ASCII)
 *     4..6   format version (u16) = 1
 *     6..8   row stride in bytes (u16)
 *     8..12  row count (u32)
 *     12..16 reserved flags (u32) = 0
 *
 *   Rows: `rowCount` fixed-stride records starting at byte 16. Each row is a
 *   dimension key (u16 dictionary index) per dimension, followed by one slot
 *   per measure (f64 for sum/avg/min/max, u32 for count). Field offsets and
 *   sizes live in the sidecar JSON meta (`layout`), offsets relative to the
 *   row start. Dimension dictionaries live in the sidecar meta too; key 0 is
 *   always the reserved "(blank)" label.
 *
 * This mirrors the wellies `.sagg` in-memory OLAP cube (same magic, header,
 * fixed-stride rows and sidecar layout meta) generalized from a hard-coded
 * pipe-network schema to arbitrary BI dimensions/measures.
 *
 * See docs/SAGG_FORMAT.md for the full specification.
 */

export const SAGG_MAGIC = "SAGG";
export const SAGG_VERSION = 1;
export const SAGG_HEADER_BYTES = 16;
export const BLANK_LABEL = "(blank)";

export type SaggMeasureType = "f64" | "u32";
export type SaggAgg = "sum" | "avg" | "min" | "max" | "count";

export interface SaggMeasure {
	/** Output column name. */
	name: string;
	/** Storage type: f64 for sum/avg/min/max, u32 for count. */
	type: SaggMeasureType;
	/** Aggregation that produced this measure. */
	agg: SaggAgg;
}

export interface SaggDimension {
	/** Dimension (group-by) column name. */
	name: string;
	/** Dictionary labels indexed by key; index 0 is always "(blank)". */
	dictionary: string[];
}

export interface SaggLayoutEntry {
	/** Byte offset within a row. */
	offset: number;
	/** Byte size (2 for u16 dimension keys, 8 for f64, 4 for u32). */
	size: number;
	/** "u16" | "f64" | "u32". */
	type: string;
}

export interface SaggMeta {
	version: number;
	name: string;
	/** sha256 hex of the .sagg payload (content hash, wellies convention). */
	hash?: string;
	generatedAt?: string;
	source?: { dataset?: string; csv?: string; parquet?: string };
	dimensions: SaggDimension[];
	measures: SaggMeasure[];
	rowCount: number;
	stride: number;
	/** Field name -> position within a row (offset relative to row start). */
	layout: Record<string, SaggLayoutEntry>;
}

/** One pre-aggregated cube row as handed to the writer. */
export interface SaggGroupInput {
	/** Dimension name -> raw value (stringified by the writer; null/"" -> blank). */
	dims: Record<string, string | number | null | undefined>;
	/** Measure name -> numeric value. */
	measures: Record<string, number>;
}