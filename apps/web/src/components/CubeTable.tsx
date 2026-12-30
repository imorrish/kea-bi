import { useMemo } from "react";
import {
	createColumnHelper,
	createFilteredRowModel,
	createSortedRowModel,
	columnFilteringFeature,
	globalFilteringFeature,
	rowSortingFeature,
	tableFeatures,
	useTable,
	type Column,
} from "@tanstack/react-table";
import type { SaggCube } from "@kea-bi/sagg";
import type { CubeFilters } from "@kea-bi/sagg";
import { fmtFull } from "../lib/format";

/**
 * v9 feature composition — module scope so it stays referentially stable.
 * Row-model slots come after their prerequisite features: the filtered model
 * backs the global filter, the sorted model backs header-click sorting.
 */
const features = tableFeatures({
	columnFilteringFeature,
	globalFilteringFeature,
	rowSortingFeature,
	filteredRowModel: createFilteredRowModel(),
	sortedRowModel: createSortedRowModel(),
});

type CubeRow = Record<string, string | number>;
type CubeColumn = Column<typeof features, CubeRow, string | number>;

function sortGlyph(column: CubeColumn): string {
	const sorted = column.getIsSorted();
	if (sorted === "asc") return " ▲";
	if (sorted === "desc") return " ▼";
	return "";
}

interface CubeTableProps {
	cube: SaggCube;
	rows: CubeRow[];
	filters: CubeFilters;
}

/**
 * The reporting grid: TanStack Table v9 over flat .sagg rows (dimension
 * labels + measure values). Client-side global filter and column sorting run
 * straight off the fixed-stride buffer — no server round-trip.
 */
export function CubeTable({ cube, rows, filters }: CubeTableProps) {
	const data = useMemo(() => rows, [rows]);

	const columns = useMemo(() => {
		const helper = createColumnHelper<typeof features, CubeRow>();
		const headerBtn = (label: string) => (ctx: { column: CubeColumn }) => (
			<button type="button" className="th-sort" onClick={ctx.column.getToggleSortingHandler()}>
				{label}
				{sortGlyph(ctx.column)}
			</button>
		);

		const dimCols = cube.dimensionNames.map((dim) =>
			helper.accessor(dim, { header: headerBtn(dim) }),
		);
		const measureCols = cube.measureNames.map((measure) =>
			helper.accessor(measure, {
				header: headerBtn(measure),
				cell: (ctx) => fmtFull(ctx.getValue() as number),
			}),
		);
		return helper.columns([...dimCols, ...measureCols]);
	}, [cube]);

	const table = useTable({ features, columns, data });

	return (
		<div className="cube-table-wrap">
			<div className="table-toolbar">
				<input
					type="search"
					className="input"
					placeholder="Filter groups…"
					aria-label="Filter cube rows"
					value={String(table.state.globalFilter ?? "")}
					onChange={(e) => table.setGlobalFilter(e.target.value)}
				/>
				<span className="muted">
					{table.getRowModel().rows.length} of {data.length} groups
					{Object.keys(filters).length > 0 ? " (filtered by cube chips)" : ""}
				</span>
			</div>
			<div className="table-scroll">
				<table className="table">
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