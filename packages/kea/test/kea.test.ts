import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SaggCube } from "@kea-bi/sagg";
import { buildCube, csvToParquet, distinctValues, queryRows } from "../src/index";

const SAMPLE_CSV = join(import.meta.dir, "../../../samples/sales.csv");
const workDir = mkdtempSync(join(tmpdir(), "kea-bi-test-"));
const parquetPath = join(workDir, "sales.parquet");

const ingest = csvToParquet(SAMPLE_CSV, parquetPath);

describe("kea ingest", () => {
	test("infers schema, counts rows and writes parquet", () => {
		expect(ingest.rowCount).toBe(2500);
		expect(ingest.bytes).toBeGreaterThan(0);
		const names = ingest.schema.map((s) => s.name);
		expect(names).toContain("order_id");
		expect(names).toContain("revenue");
		expect(ingest.schema.find((s) => s.name === "quantity")?.dtype).toMatch(/Int/);
		expect(ingest.schema.find((s) => s.name === "revenue")?.dtype).toBe("Float64");
	});

	test("parses fully-quoted CSVs (RFC 4180): embedded commas, escaped quotes, CRLF, BOM", () => {
		const quotedCsv = join(workDir, "quoted.csv");
		const bom = "\ufeff";
		const content =
			bom +
			'"order_id","country","product"\r\n' +
			'"SO-1","New Zealand","Pressure Node"\r\n' +
			'"SO-2","Germany, Central","Widget ""Pro"" Edition"\r\n' +
			'"SO-3","Japan","Support, Tier 1"\r\n';
		Bun.write(quotedCsv, content);
		const out = join(workDir, "quoted.parquet");
		const result = csvToParquet(quotedCsv, out);

		expect(result.rowCount).toBe(3);
		// BOM must not leak into the first header name; quotes must be stripped.
		expect(result.schema.map((s) => s.name)).toEqual(["order_id", "country", "product"]);

		const page = queryRows(out, { limit: 10 });
		const countries = page.rows.map((r) => r.country);
		expect(countries).toEqual(["New Zealand", "Germany, Central", "Japan"]);
		const products = page.rows.map((r) => r.product);
		expect(products).toContain('Widget "Pro" Edition');
		expect(products).toContain("Support, Tier 1");
	});

	test("infers types over the whole file, not just the first ~100 rows", () => {
		// Polars' default CSV schema inference samples only the first ~100 data
		// rows. A column of integers that switches to floats later (the shape of
		// most real exports — e.g. zeros until the first fractional value) must
		// still be inferred as Float64, or the sink dies mid-file.
		const lines = ['"v","tag"'];
		for (let i = 0; i < 150; i++) lines.push('"1","a"');
		lines.push('"1.5","b"');
		const lateCsv = join(workDir, "late-float.csv");
		Bun.write(lateCsv, lines.join("\n"));
		const out = join(workDir, "late-float.parquet");
		const result = csvToParquet(lateCsv, out);

		expect(result.rowCount).toBe(151);
		expect(result.schema.find((s) => s.name === "v")?.dtype).toBe("Float64");

		const page = queryRows(out, { limit: 200 });
		expect(page.rowCount).toBe(151);
		expect(page.rows[150].v).toBe(1.5);
	});
});

describe("kea lake queries", () => {
	test("paginates rows", () => {
		const page = queryRows(parquetPath, { limit: 10, offset: 20, sortBy: "order_id", sortDir: "asc" });
		expect(page.rows.length).toBe(10);
		expect(page.rowCount).toBe(2500);
		expect(page.rows[0].order_id).toBe("SO-000021");
	});

	test("search filters across columns", () => {
		const page = queryRows(parquetPath, { limit: 100, search: "New Zealand" });
		expect(page.rows.length).toBeGreaterThan(0);
		for (const row of page.rows) {
			expect(String(row.country)).toBe("New Zealand");
		}
	});

	test("distinct values for a dimension", () => {
		const values = distinctValues(parquetPath, "region");
		expect(values.map((v) => v.value).sort()).toEqual(["AMER", "ANZ", "APAC", "EMEA"]);
		const total = values.reduce((acc, v) => acc + v.count, 0);
		expect(total).toBe(2500);
	});
});

describe("kea cube builder", () => {
	const built = buildCube(parquetPath, {
		name: "sales_by_region_channel",
		dimensions: ["region", "channel"],
		measures: [
			{ column: "revenue", agg: "sum", as: "revenue" },
			{ column: "quantity", agg: "sum", as: "units" },
			{ agg: "count", as: "orders" },
		],
	});

	test("packs a .sagg cube that reads back correctly", () => {
		const cube = SaggCube.fromBytes(built.bytes, built.meta);
		const totals = cube.totals();
		expect(totals.rowCount).toBe(built.groups);
		expect(totals.values.orders).toBe(2500);

		// Cross-check revenue against a naive pass over the CSV.
		const text = readFileSync(SAMPLE_CSV, "utf8");
		const lines = text.trim().split(/\r?\n/).slice(1);
		let expected = 0;
		for (const line of lines) expected += Number(line.split(",")[10]);
		expect(totals.values.revenue).toBeCloseTo(expected, 1);
	});

	test("group rows carry labels and shares", () => {
		const cube = SaggCube.fromBytes(built.bytes, built.meta);
		const rows = cube.groupBy("region", { orderBy: "revenue" });
		expect(rows.length).toBe(4);
		const sumShare = rows.reduce((acc, r) => acc + (r.sharePct ?? 0), 0);
		expect(sumShare).toBeCloseTo(100, 0);
	});
});

// cleanup after all tests in this file
afterAll(() => rmSync(workDir, { recursive: true, force: true }));