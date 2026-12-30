import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { MANIFEST_PATH, ensureDataDirs } from "./config";

export interface ManifestArtifact {
	sha256: string;
	size: number;
	path: string;
}

export interface Manifest {
	version: 1;
	updated: string;
	artifacts: Record<string, ManifestArtifact>;
}

export function readManifest(): Manifest {
	try {
		if (!existsSync(MANIFEST_PATH)) {
			return { version: 1, updated: new Date().toISOString(), artifacts: {} };
		}
		return JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as Manifest;
	} catch {
		return { version: 1, updated: new Date().toISOString(), artifacts: {} };
	}
}

function saveManifest(manifest: Manifest): void {
	ensureDataDirs();
	const tmp = `${MANIFEST_PATH}.tmp`;
	writeFileSync(tmp, JSON.stringify(manifest, null, 2));
	renameSync(tmp, MANIFEST_PATH);
}

export function sha256File(absPath: string): string {
	const buf = readFileSync(absPath);
	return createHash("sha256").update(buf).digest("hex");
}

/** Registers (or replaces) a content-hashed artifact entry, wellies-style. */
export function recordArtifact(relPath: string, absPath: string): ManifestArtifact {
	const manifest = readManifest();
	const artifact: ManifestArtifact = {
		sha256: sha256File(absPath),
		size: readFileSync(absPath).length,
		path: relPath,
	};
	manifest.artifacts[relPath] = artifact;
	manifest.updated = new Date().toISOString();
	saveManifest(manifest);
	return artifact;
}

export function dropArtifacts(relPaths: string[]): void {
	const manifest = readManifest();
	for (const p of relPaths) delete manifest.artifacts[p];
	manifest.updated = new Date().toISOString();
	saveManifest(manifest);
}