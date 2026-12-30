import { mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

/** Root of all runtime artifacts (gitignored). Override with KEA_DATA_DIR. */
export const DATA_DIR = process.env.KEA_DATA_DIR ?? join(import.meta.dir, "../../data");
export const LAKE_DIR = join(DATA_DIR, "lake");
export const CUBES_DIR = join(DATA_DIR, "cubes");
export const TMP_DIR = join(DATA_DIR, "tmp");
export const CATALOG_PATH = join(DATA_DIR, "catalog.json");
export const MANIFEST_PATH = join(DATA_DIR, "manifest.json");

export function ensureDataDirs(): void {
	for (const dir of [DATA_DIR, LAKE_DIR, CUBES_DIR, TMP_DIR]) {
		mkdirSync(dir, { recursive: true });
	}
}

/** data/-relative path helpers */
export const lakePath = (id: string) => join(LAKE_DIR, `${id}.parquet`);
export const cubePath = (id: string) => join(CUBES_DIR, `${id}.sagg`);
export const cubeMetaPath = (id: string) => join(CUBES_DIR, `${id}.sagg.json`);

/** Best-effort file removal — never throws (missing file is fine). */
export function removeFile(path: string): void {
	try {
		unlinkSync(path);
	} catch {
		/* ENOENT or similar — nothing to clean */
	}
}