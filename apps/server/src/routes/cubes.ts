import { randomUUID } from "node:crypto";
import { existsSync, unlink, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { buildCube, type CubeSpec } from "@kea-bi/kea";
import { DATA_DIR, cubeMetaPath, cubePath, lakePath } from "../config";
import { addCube, findCube, getDataset, removeCube, type CubeRecord } from "../catalog";
import { dropArtifacts, recordArtifact } from "../manifest";

const app = new Hono();

interface CubeRequestBody {
	name?: string;
	dimensions?: string[];
	measures?: CubeSpec["measures"];
}

app.post("/datasets/:id/cubes", async (c) => {
	const dataset = getDataset(c.req.param("id"));
	if (!dataset) return c.json({ error: "Dataset not found" }, 404);

	let body: CubeRequestBody;
	try {
		body = (await c.req.json()) as CubeRequestBody;
	} catch {
		return c.json({ error: "Invalid JSON body" }, 400);
	}
	if (!body.dimensions?.length) return c.json({ error: "Pick at least one dimension" }, 400);
	if (!body.measures?.length) return c.json({ error: "Pick at least one measure" }, 400);

	const id = `cube-${randomUUID().slice(0, 8)}`;
	const name = (body.name ?? `${dataset.name} cube`).trim() || `${dataset.name} cube`;

	try {
		const spec: CubeSpec = { name, dimensions: body.dimensions, measures: body.measures };
		const built = buildCube(join(DATA_DIR, dataset.parquet), spec, {
			dataset: dataset.id,
			csv: dataset.sourceCsv,
			parquet: dataset.parquet,
		});

		writeFileSync(cubePath(id), Buffer.from(built.bytes));
		const metaWithHash = { ...built.meta, hash: undefined as string | undefined };
		// Content hash goes in the sidecar meta (wellies convention).
		const { createHash } = await import("node:crypto");
		metaWithHash.hash = createHash("sha256").update(Buffer.from(built.bytes)).digest("hex");
		writeFileSync(cubeMetaPath(id), JSON.stringify(metaWithHash, null, 2));

		const record: CubeRecord = {
			id,
			name,
			dimensions: built.meta.dimensions.map((d) => d.name),
			measures: body.measures.map((m) => ({ name: m.as, agg: m.agg, column: m.column, expr: m.expr })),
			sagg: `cubes/${id}.sagg`,
			meta: `cubes/${id}.sagg.json`,
			groupCount: built.groups,
			stride: built.meta.stride,
			bytes: built.bytes.byteLength,
			sha256: metaWithHash.hash!,
			builtAt: new Date().toISOString(),
			sql: built.sql,
		};
		addCube(dataset.id, record);
		recordArtifact(`cubes/${id}.sagg`, cubePath(id));
		recordArtifact(`cubes/${id}.sagg.json`, cubeMetaPath(id));
		return c.json({ cube: record, meta: metaWithHash }, 201);
	} catch (err) {
		// Clean up partial writes on failure.
		for (const p of [cubePath(id), cubeMetaPath(id)]) {
			if (existsSync(p)) unlink(p, () => {});
		}
		return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
	}
});

app.get("/datasets/:id/cubes", (c) => {
	const dataset = getDataset(c.req.param("id"));
	if (!dataset) return c.json({ error: "Dataset not found" }, 404);
	return c.json({ cubes: dataset.cubes });
});

app.get("/cubes/:id/meta", async (c) => {
	const found = findCube(c.req.param("id"));
	if (!found) return c.json({ error: "Cube not found" }, 404);
	const metaAbs = join(DATA_DIR, found.cube.meta);
	if (!existsSync(metaAbs)) return c.json({ error: "Cube meta missing" }, 410);
	return c.json({
		dataset: { id: found.dataset.id, name: found.dataset.name },
		cube: found.cube,
		meta: JSON.parse(await Bun.file(metaAbs).text()),
	});
});

app.get("/cubes/:id/data", async (c) => {
	const found = findCube(c.req.param("id"));
	if (!found) return c.json({ error: "Cube not found" }, 404);
	const abs = join(DATA_DIR, found.cube.sagg);
	if (!existsSync(abs)) return c.json({ error: "Cube payload missing" }, 410);
	const buf = await Bun.file(abs).arrayBuffer();
	return new Response(buf, {
		headers: {
			"Content-Type": "application/octet-stream",
			"Content-Disposition": `inline; filename="${found.cube.id}.sagg"`,
			"Cache-Control": "no-store",
		},
	});
});

app.delete("/cubes/:id", (c) => {
	const cubeId = c.req.param("id");
	const removed = removeCube(cubeId);
	if (!removed) return c.json({ error: "Cube not found" }, 404);
	dropArtifacts([removed.cube.sagg, removed.cube.meta]);
	for (const p of [cubePath(cubeId), cubeMetaPath(cubeId)]) {
		if (existsSync(p)) unlink(p, () => {});
	}
	return c.json({ ok: true });
});

export { app as cubeRoutes };