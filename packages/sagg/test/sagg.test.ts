import { describe, expect, test } from "bun:test";
import { buildSaggCube } from "../src/writer";
import { SaggCube } from "../src/cube";
import { BLANK_LABEL, SAGG_MAGIC } from "../src/types";

const measures = [
	{ name: "revenue", type: "f64" as const, agg: "sum" as const },
	{ name: "orders", type: "u32" as const, agg: "count" as const },
];

function sampleGroups() {
	return [
		{ dims: { region: "ANZ", channel: "Online" }, measures: { revenue: 1000.5, orders: 4 } },
		{ dims: { region: "ANZ", channel: "Retail" }, measures: { revenue: 250.25, orders: 1 } },
		{ dims: { region: "EMEA", channel: "Online" }, measures: { revenue: 900, orders: 3 } },
		{ dims: { region: null, channel: "Online" }, measures: { revenue: 75.125, orders: 2 } },
	];
}

describe("buildSaggCube + SaggCube round-trip", () => {
	const { bytes, meta } = buildSaggCube({
		name: "sales_by_region",
		dimensions: [{ name: "region" }, { name: "channel" }],
		measures,
		groups: sampleGroups(),
	});

	test("writes the SAGG magic and consistent header", () => {
		const view = new DataView(bytes);
		expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe(SAGG_MAGIC);
		expect(view.getUint16(4, true)).toBe(1);
		expect(view.getUint16(6, true)).toBe(meta.stride);
		expect(view.getUint32(8, true)).toBe(4);
		expect(bytes.byteLength).toBe(16 + 4 * meta.stride);
		expect(meta.stride).toBe(2 * 2 + 8 + 4);
	});

	test("reader recovers totals across all rows", () => {
		const cube = SaggCube.fromBytes(bytes, meta);
		const { rowCount, values } = cube.totals();
		expect(rowCount).toBe(4);
		expect(values.revenue).toBeCloseTo(2225.875, 6);
		expect(values.orders).toBe(10);
	});

	test("groupBy aggregates by dimension with share percentages", () => {
		const cube = SaggCube.fromBytes(bytes, meta);
		const rows = cube.groupBy("region", { orderBy: "revenue" });
		expect(rows.length).toBe(3);
		expect(rows[0].label).toBe("ANZ");
		expect(rows[0].values.revenue).toBeCloseTo(1250.75, 6);
		expect(rows[0].sharePct).toBeCloseTo(56.2, 1);
		expect(rows.at(-1)!.label).toBe(BLANK_LABEL);
	});

	test("groupBy supports a secondary split dimension", () => {
		const cube = SaggCube.fromBytes(bytes, meta);
		const rows = cube.groupBy("region", { splitBy: "channel", orderBy: "revenue" });
		const anz = rows.find((r) => r.label === "ANZ")!;
		expect(anz.splits?.length).toBe(2);
		expect(anz.splits!.map((s) => s.label)).toContain("Online");
		expect(anz.splits!.find((s) => s.label === "Online")!.values.revenue).toBeCloseTo(1000.5, 6);
	});

	test("filters select rows by dictionary labels", () => {
		const cube = SaggCube.fromBytes(bytes, meta);
		const { values, rowCount } = cube.totals({ region: new Set(["EMEA"]) });
		expect(rowCount).toBe(1);
		expect(values.revenue).toBeCloseTo(900, 6);

		const multi = cube.totals({ channel: new Set(["Online", "Retail"]) });
		expect(multi.rowCount).toBe(4);

		const blank = cube.totals({ region: BLANK_LABEL });
		expect(blank.rowCount).toBe(1);
	});

	test("flat rows resolve dimension labels", () => {
		const cube = SaggCube.fromBytes(bytes, meta);
		const rows = cube.rows();
		expect(rows.length).toBe(4);
		expect(rows[0]).toEqual({ region: "ANZ", channel: "Online", revenue: 1000.5, orders: 4 });
	});

	test("rejects a non-SAGG buffer", () => {
		expect(() => SaggCube.fromBytes(new ArrayBuffer(32))).toThrow(/Invalid SAGG header/);
	});
});