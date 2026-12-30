import type { SaggMeta } from "@kea-bi/sagg";

export interface SchemaField {
	name: string;
	dtype: string;
}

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
	parquet: string;
	schema: SchemaField[];
	rowCount: number;
	bytes: number;
	importedAt: string;
	cubes: CubeRecord[];
}

export interface RowPage {
	rows: Record<string, unknown>[];
	rowCount: number;
	matchCount: number;
	columns: string[];
	limit: number;
	offset: number;
	datasetId: string;
}

export interface DistinctValue {
	value: string;
	count: number;
}

export interface CubeMetaPayload {
	dataset: { id: string; name: string };
	cube: CubeRecord;
	meta: SaggMeta;
}

const BASE = "/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(BASE + path, init);
	if (!res.ok) {
		let message = `${res.status} ${res.statusText}`;
		try {
			const body = (await res.json()) as { error?: string };
			if (body.error) message = body.error;
		} catch {
			/* keep status text */
		}
		throw new Error(message);
	}
	return (await res.json()) as T;
}

export const api = {
	health: () => request<{ ok: boolean; name: string; version: string }>("/health"),

	listDatasets: () => request<{ datasets: DatasetRecord[] }>("/datasets"),

	getDataset: (id: string) => request<DatasetRecord>(`/datasets/${id}`),

	uploadDataset: async (file: File, name?: string) => {
		const form = new FormData();
		form.set("file", file);
		if (name) form.set("name", name);
		return request<DatasetRecord>("/datasets", { method: "POST", body: form });
	},

	deleteDataset: (id: string) => request<{ ok: boolean }>(`/datasets/${id}`, { method: "DELETE" }),

	queryRows: (
		id: string,
		params: { limit?: number; offset?: number; sortBy?: string; sortDir?: "asc" | "desc"; search?: string } = {},
	) => {
		const qs = new URLSearchParams();
		for (const [k, v] of Object.entries(params)) {
			if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
		}
		const suffix = qs.toString() ? `?${qs.toString()}` : "";
		return request<RowPage>(`/datasets/${id}/rows${suffix}`);
	},

	distinctValues: (id: string, column: string) =>
		request<{ column: string; values: DistinctValue[] }>(`/datasets/${id}/values/${encodeURIComponent(column)}`),

	buildCube: (
		id: string,
		body: { name?: string; dimensions: string[]; measures: { column?: string; expr?: string; agg: string; as: string }[] },
	) => request<{ cube: CubeRecord; meta: SaggMeta }>(`/datasets/${id}/cubes`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	}),

	cubeMeta: (cubeId: string) => request<CubeMetaPayload>(`/cubes/${cubeId}/meta`),

	cubeData: async (cubeId: string): Promise<ArrayBuffer> => {
		const res = await fetch(`${BASE}/cubes/${cubeId}/data`);
		if (!res.ok) throw new Error(`Cube payload fetch failed: ${res.status}`);
		return res.arrayBuffer();
	},

	deleteCube: (cubeId: string) => request<{ ok: boolean }>(`/cubes/${cubeId}`, { method: "DELETE" }),
};

/** TanStack Query key factory. */
export const qk = {
	datasets: ["datasets"] as const,
	dataset: (id: string) => ["dataset", id] as const,
	rows: (id: string, params: Record<string, unknown>) => ["rows", id, params] as const,
	cubes: (datasetId: string) => ["cubes", datasetId] as const,
	cube: (cubeId: string) => ["cube", cubeId] as const,
};