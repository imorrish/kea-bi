import { Hono } from "hono";
import { cors } from "hono/cors";
import { ensureDataDirs } from "./config";
import { readManifest } from "./manifest";
import { datasetRoutes } from "./routes/datasets";
import { cubeRoutes } from "./routes/cubes";

ensureDataDirs();

const app = new Hono();

app.use("*", cors());

app.get("/api/health", (c) =>
	c.json({ ok: true, name: "kea-bi", version: "0.1.0", engine: "bun-polars" }),
);

app.get("/api/manifest", (c) => c.json(readManifest()));

app.route("/api/datasets", datasetRoutes);
app.route("/api", cubeRoutes);

app.notFound((c) => c.json({ error: "Not found" }, 404));

export default {
	port: Number(process.env.PORT ?? 3001),
	fetch: app.fetch,
};