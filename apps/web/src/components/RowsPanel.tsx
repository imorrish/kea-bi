import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createColumnHelper, tableFeatures, useTable, type Column } from "@tanstack/react-table";
import { api, qk, type DatasetRecord } from "../api";

/** Core-only feature set: the rows panel is server-paginated, not client-sorted. */
const features = tableFeatures({});

type Row = Record<string, unknown>;

interface RowsPanelProps {
	dataset: DatasetRecord;
}

/**
 * Raw lake browser: every row of the Parquet file, paginated server-side by
 * bun-polars (LIMIT/OFFSET + ILIKE search + ORDER BY), rendered through
 * TanStack Table's core row model.
 */
export function RowsPanel({ dataset }: RowsPanelProps) {
	const [search, setSearch] = useState("");
	const [debounced, setDebounced] = useState("");
	const [sortBy, setSortBy] = useState<string | undefined>(undefined);
	const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
	const [offset, setOffset] = useState(0);
	const [limit, setLimit] = useState(50);

	useEffect(() => {
		const t = setTimeout(() => {
			setDebounced(search);
			setOffset(0);
		}, 300);
		return () => clearTimeout(t);
	}, [search]);

	const params = useMemo(
		() => ({ search: debounced || undefined, sortBy, sortDir: sortBy ? sortDir : undefined, offset, limit }),
		[debounced, sortBy, sortDir, offset, limit],
	);

	const rowsQuery = useQuery({
		queryKey: qk.rows(dataset.id, params),
		queryFn: () => api.queryRows(dataset.id, params),
	});

	const data = useMemo(() => rowsQuery.data?.rows ?? [], [rowsQuery.data]);

	const columns = useMemo(() => {
		const helper = createColumnHelper<typeof features, Row>();
		return helper.columns(
			dataset.schema.map((field) =>
				helper.accessor(field.name, {
					header: (ctx: { column: Column<typeof features, Row> }) => (
						<button
							type="button"
							className="th-sort"
							onClick={() => {
								setSortBy((prev) => (prev === field.name ? (prev && sortDir === "asc" ? field.name : prev) : field.name));
								setSortDir((prev) => (sortBy === field.name && prev === "asc" ? "desc" : "asc"));
								setOffset(0);
							}}
						>
							{field.name}
							{sortBy === field.name ? (sortDir === "asc" ? " ▲" : " ▼") : ""}
						</button>
					),
					cell: (ctx) => {
						const v = ctx.getValue();
						return v == null ? <span className="null">null</span> : String(v);
					},
				}),
			),
		);
	}, [dataset.schema, sortBy, sortDir]);

	const table = useTable({ features, columns, data });

	const total = rowsQuery.data?.rowCount ?? 0;
	const matchCount = rowsQuery.data?.matchCount ?? total;
	const from = matchCount === 0 ? 0 : offset + 1;
	const to = Math.min(offset + limit, matchCount);

	return (
		<div className="card rows-panel">
			<div className="table-toolbar">
				<input
					type="search"
					className="input"
					placeholder="Search all columns…"
					aria-label="Search rows"
					value={search}
					onChange={(e) => setSearch(e.target.value)}
				/>
				<span className="muted">
					{rowsQuery.isPending
						? "Loading…"
						: `${from}–${to} of ${matchCount.toLocaleString()} rows${matchCount !== total ? ` (filtered from ${total.toLocaleString()})` : ""}`}
				</span>
				<div className="spacer" />
				<select className="input select" value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setOffset(0); }} aria-label="Rows per page">
					{[25, 50, 100, 250].map((n) => (
						<option key={n} value={n}>
							{n} / page
						</option>
					))}
				</select>
				<button type="button" className="btn" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
					← Prev
				</button>
				<button type="button" className="btn" disabled={offset + limit >= matchCount} onClick={() => setOffset(offset + limit)}>
					Next →
				</button>
			</div>
			{rowsQuery.error && <p className="error">{String((rowsQuery.error as Error).message)}</p>}
			<div className="table-scroll">
				<table className="table table-compact">
					<thead>
						{table.getHeaderGroups().map((group) => (
							<tr key={group.id}>
								{group.headers.map((header) => (
									<th key={header.id}>
										{header.isPlaceholder ? null : <table.FlexRender header={header} />}
									</th>
								))}
							</tr>
						))}
					</thead>
					<tbody>
						{table.getRowModel().rows.map((row) => (
							<tr key={row.id}>
								{row.getAllCells().map((cell) => (
									<td key={cell.id}>
										<table.FlexRender cell={cell} />
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</div>
	);
}