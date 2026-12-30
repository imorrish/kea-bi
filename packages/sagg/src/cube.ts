import {
	BLANK_LABEL,
	SAGG_HEADER_BYTES,
	SAGG_MAGIC,
	type SaggDimension,
	type SaggMeta,
} from "./types";

/** A filter value per dimension: a Set of labels (multi-select), a single label, or null/undefined for "any". */
export type CubeFilterValue = Set<string> | string | null;
export type CubeFilters = Record<string, CubeFilterValue>;

export interface CubeSplit {
	key: number;
	label: string;
	values: Record<string, number>;
	sharePct: number | null;
}

export interface CubeGroupRow {
	key: number;
	label: string;
	values: Record<string, number>;
	sharePct: number | null;
	splits?: CubeSplit[];
}

export interface GroupByOptions {
	filters?: CubeFilters;
	/** Optional secondary dimension; each group carries `splits` for it. */
	splitBy?: string | null;
	/** Measure to order by (defaults to the first measure). */
	orderBy?: string;
	orderDir?: "asc" | "desc";
	limit?: number;
}

/**
 * In-memory reader for `.sagg` binary aggregate cubes — the generalized
 * sibling of wellies' `SpatialAggregateCube`. Fixed-stride DataView scans,
 * single-pass filtering, dictionary-resolved labels. Isomorphic (runs in Bun
 * and the browser).
 */
export class SaggCube {
	private view: DataView;
	private rowCount: number;
	private stride: number;
	readonly meta: SaggMeta;

	constructor(buffer: ArrayBuffer, meta?: SaggMeta) {
		this.view = new DataView(buffer);
		const magic = String.fromCharCode(
			this.view.getUint8(0),
			this.view.getUint8(1),
			this.view.getUint8(2),
			this.view.getUint8(3),
		);
		if (magic !== SAGG_MAGIC) throw new Error(`Invalid SAGG header: ${magic}`);

		this.meta =
			meta ??
			({
				version: this.view.getUint16(4, true),
				name: "",
				dimensions: [],
				measures: [],
				rowCount: 0,
				stride: 0,
				layout: {},
			} satisfies SaggMeta);
		this.stride = this.view.getUint16(6, true) || this.meta.stride || 0;
		this.rowCount = this.view.getUint32(8, true) || this.meta.rowCount || 0;

		if (this.stride === 0) throw new Error("Invalid SAGG cube: stride is 0");
		if (SAGG_HEADER_BYTES + this.rowCount * this.stride > buffer.byteLength) {
			throw new Error(
				`Invalid SAGG cube: truncated buffer (need ${SAGG_HEADER_BYTES + this.rowCount * this.stride} bytes, have ${buffer.byteLength})`,
			);
		}
	}

	static fromBytes(bytes: ArrayBuffer, meta?: SaggMeta): SaggCube {
		return new SaggCube(bytes, meta);
	}

	get dimensionNames(): string[] {
		return this.meta.dimensions.map((d) => d.name);
	}

	get measureNames(): string[] {
		return this.meta.measures.map((m) => m.name);
	}

	dimension(dim: string): SaggDimension {
		const found = this.meta.dimensions.find((d) => d.name === dim);
		if (!found) throw new Error(`Unknown dimension: ${dim}`);
		return found;
	}

	/** Dictionary labels for a dimension (index 0 is "(blank)"). */
	dimValues(dim: string): string[] {
		return this.dimension(dim).dictionary;
	}

	labelOf(dim: string, key: number): string {
		return this.dimValues(dim)[key] ?? `${BLANK_LABEL}?${key}`;
	}

	private rowBase(r: number): number {
		return SAGG_HEADER_BYTES + r * this.stride;
	}

	private readDim(r: number, dim: string): number {
		const entry = this.meta.layout[dim];
		if (!entry) throw new Error(`Unknown dimension: ${dim}`);
		return this.view.getUint16(this.rowBase(r) + entry.offset, true);
	}

	private readMeasure(r: number, name: string): number {
		const entry = this.meta.layout[name];
		if (!entry) throw new Error(`Unknown measure: ${name}`);
		const base = this.rowBase(r) + entry.offset;
		return entry.type === "f64" ? this.view.getFloat64(base, true) : this.view.getUint32(base, true);
	}

	/** True when row `r` passes all active dimension filters. */
	matchesFilters(r: number, filters?: CubeFilters): boolean {
		if (!filters) return true;
		for (const [dim, val] of Object.entries(filters)) {
			if (val == null) continue;
			const label = this.labelOf(dim, this.readDim(r, dim));
			if (val instanceof Set) {
				if (val.size > 0 && !val.has(label)) return false;
			} else if (val !== "" && label !== val) {
				return false;
			}
		}
		return true;
	}

	/** Single-pass totals across all (matching) rows. */
	totals(filters?: CubeFilters): { rowCount: number; values: Record<string, number> } {
		const values: Record<string, number> = {};
		for (const m of this.meta.measures) values[m.name] = 0;
		let matched = 0;
		for (let r = 0; r < this.rowCount; r++) {
			if (!this.matchesFilters(r, filters)) continue;
			matched++;
			for (const m of this.meta.measures) values[m.name] += this.readMeasure(r, m.name);
		}
		return { rowCount: matched, values };
	}

	/**
	 * Re-aggregate matching cube rows by one dimension (optionally split by a
	 * second). Mirrors the wellies `groupBy` contract: buckets keyed by
	 * dimension key, share percentages against the grand total of the first
	 * measure, optional secondary splits per bucket.
	 */
	groupBy(dim: string, opts: GroupByOptions = {}): CubeGroupRow[] {
		const primary = this.dimension(dim);
		const splitDim = opts.splitBy && opts.splitBy !== dim ? this.dimension(opts.splitBy) : null;
		const measures = this.meta.measures;
		const n = measures.length;

		interface Bucket {
			key: number;
			values: number[];
			splits?: Map<number, number[]>;
		}
		const buckets = new Map<number, Bucket>();

		for (let r = 0; r < this.rowCount; r++) {
			if (!this.matchesFilters(r, opts.filters)) continue;
			const key = this.readDim(r, dim);
			let bucket = buckets.get(key);
			if (!bucket) {
				bucket = {
					key,
					values: new Array<number>(n).fill(0),
					splits: splitDim ? new Map() : undefined,
				};
				buckets.set(key, bucket);
			}
			for (let mi = 0; mi < n; mi++) bucket.values[mi] += this.readMeasure(r, measures[mi].name);

			if (splitDim && bucket.splits) {
				const sk = this.readDim(r, splitDim.name);
				let sv = bucket.splits.get(sk);
				if (!sv) {
					sv = new Array<number>(n).fill(0);
					bucket.splits.set(sk, sv);
				}
				for (let mi = 0; mi < n; mi++) sv[mi] += this.readMeasure(r, measures[mi].name);
			}
		}

		const grand = new Array<number>(n).fill(0);
		for (const b of buckets.values()) {
			for (let mi = 0; mi < n; mi++) grand[mi] += b.values[mi];
		}

		const finalize = (key: number, dict: string[], values: number[]): CubeSplit => {
			const vals: Record<string, number> = {};
			measures.forEach((m, mi) => (vals[m.name] = values[mi]));
			return {
				key,
				label: dict[key] ?? `${BLANK_LABEL}?${key}`,
				values: vals,
				sharePct: grand[0] > 0 ? Number(((values[0] / grand[0]) * 100).toFixed(1)) : null,
			};
		};

		let rows: CubeGroupRow[] = [];
		for (const b of buckets.values()) {
			const row: CubeGroupRow = finalize(b.key, primary.dictionary, b.values);
			if (b.splits && splitDim) {
				row.splits = Array.from(b.splits.entries())
					.map(([sk, sv]) => finalize(sk, splitDim.dictionary, sv))
					.sort((a, b2) => b2.values[0] - a.values[0]);
			}
			rows.push(row);
		}

		const orderMeasure = opts.orderBy ?? measures[0].name;
		const dir = opts.orderDir ?? "desc";
		const orderIdx = Math.max(
			0,
			measures.findIndex((m) => m.name === orderMeasure),
		);
		rows.sort((a, b) =>
			dir === "asc"
				? a.values[measures[orderIdx].name] - b.values[measures[orderIdx].name]
				: b.values[measures[orderIdx].name] - a.values[measures[orderIdx].name],
		);
		if (opts.limit != null) rows = rows.slice(0, opts.limit);
		return rows;
	}

	/** Flat rows (dimension labels + measure values) for table display. */
	rows(filters?: CubeFilters, opts: { limit?: number; offset?: number } = {}): Record<string, unknown>[] {
		const out: Record<string, unknown>[] = [];
		const offset = opts.offset ?? 0;
		const limit = opts.limit ?? this.rowCount;
		let seen = 0;
		for (let r = 0; r < this.rowCount && out.length < offset + limit; r++) {
			if (!this.matchesFilters(r, filters)) continue;
			if (seen++ < offset) continue;
			const row: Record<string, unknown> = {};
			for (const d of this.meta.dimensions) row[d.name] = this.labelOf(d.name, this.readDim(r, d.name));
			for (const m of this.meta.measures) row[m.name] = this.readMeasure(r, m.name);
			out.push(row);
		}
		return out;
	}
}