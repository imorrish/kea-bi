import {
	BLANK_LABEL,
	SAGG_HEADER_BYTES,
	SAGG_MAGIC,
	SAGG_VERSION,
	type SaggDimension,
	type SaggGroupInput,
	type SaggLayoutEntry,
	type SaggMeasure,
	type SaggMeta,
} from "./types";

export interface BuildCubeOptions {
	name: string;
	dimensions: { name: string }[];
	measures: SaggMeasure[];
	groups: SaggGroupInput[];
	source?: SaggMeta["source"];
	generatedAt?: string;
}

export interface BuiltCube {
	bytes: ArrayBuffer;
	meta: SaggMeta;
}

/**
 * Packs grouped rows into a `.sagg` binary buffer plus its sidecar meta.
 * Pure (no I/O, no crypto) so it can run anywhere; hashing is the caller's job.
 */
export function buildSaggCube(opts: BuildCubeOptions): BuiltCube {
	if (opts.dimensions.length === 0) throw new Error("A cube needs at least one dimension");
	if (opts.measures.length === 0) throw new Error("A cube needs at least one measure");

	// 1. Build dictionaries in first-appearance order; key 0 reserved for "(blank)".
	const dicts = new Map<string, Map<string, number>>();
	for (const d of opts.dimensions) dicts.set(d.name, new Map([[BLANK_LABEL, 0]]));

	const groupKeys: number[][] = [];
	for (const g of opts.groups) {
		const keys: number[] = [];
		for (const d of opts.dimensions) {
			const dict = dicts.get(d.name)!;
			const raw = g.dims[d.name];
			const label = raw === null || raw === undefined || raw === "" ? BLANK_LABEL : String(raw);
			let key = dict.get(label);
			if (key === undefined) {
				key = dict.size;
				dict.set(label, key);
			}
			keys.push(key);
		}
		groupKeys.push(keys);
	}

	// 2. Row layout: dimension keys (u16) first, then measure slots.
	const layout: Record<string, SaggLayoutEntry> = {};
	let offset = 0;
	const dimensions: SaggDimension[] = opts.dimensions.map((d) => {
		const dict = dicts.get(d.name)!;
		const dictionary = new Array<string>(dict.size);
		for (const [label, key] of dict) dictionary[key] = label;
		layout[d.name] = { offset, size: 2, type: "u16" };
		offset += 2;
		return { name: d.name, dictionary };
	});
	for (const m of opts.measures) {
		const size = m.type === "f64" ? 8 : 4;
		layout[m.name] = { offset, size, type: m.type };
		offset += size;
	}
	const stride = offset;

	// 3. Pack the buffer.
	const rowCount = opts.groups.length;
	const bytes = new ArrayBuffer(SAGG_HEADER_BYTES + rowCount * stride);
	const view = new DataView(bytes);
	for (let i = 0; i < 4; i++) view.setUint8(i, SAGG_MAGIC.charCodeAt(i));
	view.setUint16(4, SAGG_VERSION, true);
	view.setUint16(6, stride, true);
	view.setUint32(8, rowCount, true);
	view.setUint32(12, 0, true); // reserved flags

	opts.groups.forEach((g, r) => {
		const base = SAGG_HEADER_BYTES + r * stride;
		groupKeys[r].forEach((key, di) => {
			view.setUint16(base + layout[opts.dimensions[di].name].offset, key, true);
		});
		for (const m of opts.measures) {
			const entry = layout[m.name];
			const v = g.measures[m.name] ?? 0;
			if (entry.type === "f64") {
				view.setFloat64(base + entry.offset, Number.isFinite(v) ? v : 0, true);
			} else {
				view.setUint32(base + entry.offset, Math.max(0, Math.round(v)), true);
			}
		}
	});

	const meta: SaggMeta = {
		version: SAGG_VERSION,
		name: opts.name,
		generatedAt: opts.generatedAt ?? new Date().toISOString(),
		source: opts.source,
		dimensions,
		measures: opts.measures,
		rowCount,
		stride,
		layout,
	};
	return { bytes, meta };
}