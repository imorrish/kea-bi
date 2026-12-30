/**
 * SQL hardening helpers. kea-bi is local-first and single-user, but the cube
 * builder still validates every identifier and expression before it reaches
 * Polars SQL — identifiers must be plain column names, expressions may only
 * combine known columns with arithmetic.
 */

const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Arithmetic over identifiers only: no quotes, semicolons, comments or string ops. */
const EXPR_RE = /^[A-Za-z0-9_+*/().,\-\s]+$/;
const NUM_RE = /^\d+(\.\d+)?$/;

export function assertIdentifier(name: string): string {
	if (!IDENT_RE.test(name)) throw new Error(`Invalid SQL identifier: ${JSON.stringify(name)}`);
	return name;
}

/**
 * Validates a measure expression: only arithmetic tokens and identifiers that
 * exist in `knownColumns`. Returns the expression trimmed.
 */
export function assertExpression(expr: string, knownColumns: Set<string>): string {
	const trimmed = expr.trim();
	if (!trimmed) throw new Error("Empty measure expression");
	if (!EXPR_RE.test(trimmed)) {
		throw new Error(`Expression contains disallowed characters: ${JSON.stringify(expr)}`);
	}
	for (const token of trimmed.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) {
		if (NUM_RE.test(token)) continue;
		if (!knownColumns.has(token)) {
			throw new Error(`Expression references unknown column: ${JSON.stringify(token)}`);
		}
	}
	return trimmed;
}

/** Escapes a string for use as a Polars SQL string literal. */
export function quoteLiteral(value: string): string {
	return `'${value.replace(/'/g, "''")}'`;
}

export function clampLimit(value: number | undefined, fallback: number, max: number): number {
	const n = Math.floor(value ?? fallback);
	if (!Number.isFinite(n) || n <= 0) return fallback;
	return Math.min(n, max);
}