import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { CATALOG_PATH, ensureDataDirs } from "./config";

export interface CubeMeasureRecord {
	name: string;
	agg: string;
	column?: string;
	expr?: string;
}

export interface CubeRecord {
	id: string;
	name: string;
	dimensions: string[];
	measures: CubeMeasureRecord[];
	/** data/-relative paths */
	sagg: string;
	meta: string;
	groupCount: number;
	stride: number;
	bytes: number;
	sha256: string;
	builtAt: string;
	sql: string;
}

export interface DatasetRecord {
	id: string;
	name: string;
	sourceCsv: string;
	/** data/-relative path */
	parquet: string;
	schema: { name: string; dtype: string }[];
	rowCount: number;
	bytes: number;
	importedAt: string;
	cubes: CubeRecord[];
}

export interface Catalog {
	version: 1;
	datasets: DatasetRecord[];
}

const EMPTY: Catalog = { version: 1, datasets: [] };

export function readCatalog(): Catalog {
	try {
		if (!existsSync(CATALOG_PATH)) return structuredClone(EMPTY);
		const parsed = JSON.parse(readFileSync(CATALOG_PATH, "utf8")) as Catalog;
		if (!Array.isArray(parsed.datasets)) return structuredClone(EMPTY);
		return parsed;
	} catch {
		return structuredClone(EMPTY);
	}
}

function writeCatalog(catalog: Catalog): void {
	ensureDataDirs();
	const tmp = `${CATALOG_PATH}.tmp`;
	writeFileSync(tmp, JSON.stringify(catalog, null, 2));
	renameSync(tmp, CATALOG_PATH);
}

export function listDatasets(): DatasetRecord[] {
	return readCatalog().datasets;
}

export function getDataset(id: string): DatasetRecord | undefined {
	return readCatalog().datasets.find((d) => d.id === id);
}

export function upsertDataset(record: DatasetRecord): void {
	const catalog = readCatalog();
	const idx = catalog.datasets.findIndex((d) => d.id === record.id);
	if (idx >= 0) catalog.datasets[idx] = record;
	else catalog.datasets.push(record);
	writeCatalog(catalog);
}

export function removeDataset(id: string): boolean {
	const catalog = readCatalog();
	const idx = catalog.datasets.findIndex((d) => d.id === id);
	if (idx < 0) return false;
	catalog.datasets.splice(idx, 1);
	writeCatalog(catalog);
	return true;
}

export function findCube(cubeId: string): { dataset: DatasetRecord; cube: CubeRecord } | undefined {
	for (const dataset of readCatalog().datasets) {
		const cube = dataset.cubes.find((c) => c.id === cubeId);
		if (cube) return { dataset, cube };
	}
	return undefined;
}

export function addCube(datasetId: string, cube: CubeRecord): void {
	const catalog = readCatalog();
	const dataset = catalog.datasets.find((d) => d.id === datasetId);
	if (!dataset) throw new Error(`Unknown dataset: ${datasetId}`);
	dataset.cubes = dataset.cubes.filter((c) => c.id !== cube.id);
	dataset.cubes.push(cube);
	writeCatalog(catalog);
}

export function removeCube(cubeId: string): { dataset: DatasetRecord; cube: CubeRecord } | undefined {
	const found = findCube(cubeId);
	if (!found) return undefined;
	const catalog = readCatalog();
	const dataset = catalog.datasets.find((d) => d.id === found.dataset.id)!;
	dataset.cubes = dataset.cubes.filter((c) => c.id !== cubeId);
	writeCatalog(catalog);
	return found;
}