import { SaggCube } from "@kea-bi/sagg";
import { api } from "../api";

/**
 * Module-level cache of loaded .sagg cubes (binary + sidecar meta), keyed by
 * cube id. Cubes are tiny (hundreds of KB at most) and immutable once built,
 * so an in-memory Map is the right cache.
 */
const cache = new Map<string, SaggCube>();

export async function loadCube(cubeId: string): Promise<SaggCube> {
	const hit = cache.get(cubeId);
	if (hit) return hit;
	const [payload, bytes] = await Promise.all([api.cubeMeta(cubeId), api.cubeData(cubeId)]);
	const cube = SaggCube.fromBytes(bytes, payload.meta);
	cache.set(cubeId, cube);
	return cube;
}

export function peekCube(cubeId: string): SaggCube | undefined {
	return cache.get(cubeId);
}

export function evictCube(cubeId: string): void {
	cache.delete(cubeId);
}