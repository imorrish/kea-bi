import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Hono } from "hono";
import { csvToParquet, distinctValues, queryRows } from "@kea-bi/kea";
import { CATALOG_PATH, DATA_DIR, TMP_DIR, cubePath, cubeMetaPath, lakePath, removeFile } from "../config";
import { getDataset, listDatasets, removeDataset, upsertDataset, type DatasetRecord } from "../catalog";
import { dropArtifacts, recordArtifact } from "../manifest";

function slugify(input: string): string {
	const slug = input
		.toLowerCase()
		.replace(/\.csv$/i, "")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 48);
	return slug || "dataset";
}

const app = new Hono();

app.get("/", (c) => c.json({ datasets: listDatasets() }));

app.post("/", async (c) => {
	let form: FormData;
	try {
		form = await c.req.formData();
	} catch {
		return c.json({ error: "Expected multipart/form-data with a `file` field" }, 400);
	}
	const file = form.get("file");
	if (!(file instanceof File)) return c.json({ error: "Missing `file` upload" }, 400);
	if (!/\.csv$/i.test(file.name) && file.type !== "text/csv") {
		return c.json({ error: `Only CSV files are supported (got ${file.name || file.type || "unknown"})` }, 400);
	}

	const name = slugify(String(form.get("name") ?? file.name));
	const id = `${name}-${randomUUID().slice(0, 8)}`;
	const csvPath = join(TMP_DIR, `${id}.csv`);
	await Bun.write(csvPath, file);

	try {
		const parquet = lakePath(id);
		const { schema, rowCount, bytes } = csvToParquet(csvPath, parquet);
		if (schema.length === 0 || rowCount === 0) {
			removeFile(parquet);
			return c.json(
				{ error: "The CSV contained no readable rows or columns — check that it is a valid CSV export" },
				400,
			);
		}
		const record: DatasetRecord = {
			id,
			name: String(form.get("name") ?? file.name).replace(/\.csv$/i, ""),
			sourceCsv: file.name,
			parquet: `lake/${id}.parquet`,
			schema,
			rowCount,
			bytes,
			importedAt: new Date().toISOString(),
			cubes: [],
		};
		upsertDataset(record);
		recordArtifact(`lake/${id}.parquet`, parquet);
		return c.json(record, 201);
	} catch (err) {
		// Parse/ingest failures (bad rows, type mismatches, …) are the client's
		// file's fault — surface the real message instead of a bare 500.
		removeFile(lakePath(id));
		return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
	} finally {
		removeFile(csvPath);
	}
});

app.get("/:id", (c) => {
	const dataset = getDataset(c.req.param("id"));
	if (!dataset) return c.json({ error: "Dataset not found" }, 404);
	return c.json(dataset);
});

app.delete("/:id", (c) => {
	const id = c.req.param("id");
	const dataset = getDataset(id);
	if (!dataset) return c.json({ error: "Dataset not found" }, 404);

	const removed: string[] = [dataset.parquet];
	for (const cube of dataset.cubes) {
		removed.push(cube.sagg, cube.meta);
		for (const p of [cubePath(cube.id), cubeMetaPath(cube.id)]) {
			removeFile(p);
		}
	}
	removeFile(lakePath(id));
	dropArtifacts(removed);
	removeDataset(id);
	return c.json({ ok: true });
});

app.get("/:id/rows", (c) => {
	const dataset = getDataset(c.req.param("id"));
	if (!dataset) return c.json({ error: "Dataset not found" }, 404);
	const q = c.req.query();
	try {
		const result = queryRows(join(DATA_DIR, dataset.parquet), {
			limit: q.limit ? Number(q.limit) : undefined,
			offset: q.offset ? Number(q.offset) : undefined,
			sortBy: q.sortBy || undefined,
			sortDir: q.sortDir === "desc" ? "desc" : q.sortDir === "asc" ? "asc" : undefined,
			search: q.search || undefined,
		});
		return c.json({ ...result, datasetId: dataset.id });
	} catch (err) {
		return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
	}
});

app.get("/:id/values/:column", (c) => {
	const dataset = getDataset(c.req.param("id"));
	if (!dataset) return c.json({ error: "Dataset not found" }, 404);
	try {
		const values = distinctValues(join(DATA_DIR, dataset.parquet), c.req.param("column"));
		return c.json({ column: c.req.param("column"), values });
	} catch (err) {
		return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
	}
});

export { app as datasetRoutes };