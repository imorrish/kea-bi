const compact = new Intl.NumberFormat("en-NZ", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 2 });
const oneDecimal = new Intl.NumberFormat("en-NZ", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function fmtCompact(n: number): string {
	return compact.format(n);
}

export function fmtFull(n: number): string {
	return full.format(n);
}

export function fmtPct(n: number | null): string {
	return n == null ? "—" : `${oneDecimal.format(n)}%`;
}

export function fmtBytes(n: number): string {
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
	return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function fmtWhen(iso: string): string {
	try {
		return new Date(iso).toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" });
	} catch {
		return iso;
	}
}