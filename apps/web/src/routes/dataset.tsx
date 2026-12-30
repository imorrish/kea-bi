import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createRoute, useNavigate } from "@tanstack/react-router";
import type { CubeFilters, SaggCube } from "@kea-bi/sagg";
import { api, qk } from "../api";
import { loadCube, evictCube } from "../lib/cube-cache";
import { fmtBytes, fmtCompact, fmtFull, fmtWhen } from "../lib/format";
import { rootRoute } from "./root";
import { CubeBuilder } from "../components/CubeBuilder";
import { CubeTable } from "../components/CubeTable";
import { DimFilters } from "../components/DimFilters";
import { BarChart } from "../components/BarChart";
import { RowsPanel } from "../components/RowsPanel";

function DatasetPage() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { datasetId } = datasetRoute.useParams();

	const datasetQuery = useQuery({
		queryKey: qk.dataset(datasetId),
		queryFn: () => api.getDataset(datasetId),
	});
	const dataset = datasetQuery.data;

	const [selectedCubeId, setSelectedCubeId] = useState<string | null>(null);
	const [filters, setFilters] = useState<CubeFilters>({});
	const [chartDim, setChartDim] = useState<string | null>(null);
	const [chartMeasure, setChartMeasure] = useState<string | null>(null);

	// Keep the selection valid as the cube list changes.
	useEffect(() => {
		if (!dataset) return;
		if (selectedCubeId && !dataset.cubes.some((c) => c.id === selectedCubeId)) setSelectedCubeId(null);
		if (!selectedCubeId && dataset.cubes.length > 0) setSelectedCubeId(dataset.cubes[0].id);
	}, [dataset, selectedCubeId]);

	// Reset view state whenever the active cube changes.
	useEffect(() => {
		setFilters({});
		setChartDim(null);
		setChartMeasure(null);
	}, [selectedCubeId]);

	const cubeQuery = useQuery({
		queryKey: qk.cube(selectedCubeId ?? ""),
		queryFn: () => loadCube(selectedCubeId!),
		enabled: !!selectedCubeId,
	});
	const cube: SaggCube | undefined = cubeQuery.data;

	const removeCube = useMutation({
		mutationFn: (cubeId: string) => api.deleteCube(cubeId),
		onSuccess: (_res, cubeId) => {
			evictCube(cubeId);
			void queryClient.invalidateQueries({ queryKey: qk.cubes(datasetId) });
			void queryClient.invalidateQueries({ queryKey: qk.dataset(datasetId) });
		},
	});

	const totals = useMemo(() => cube?.totals(filters), [cube, filters]);
	const groups = useMemo(
		() =>
			cube
				? cube.groupBy(chartDim ?? cube.dimensionNames[0], {
						filters,
						orderBy: chartMeasure ?? cube.measureNames[0],
					})
				: [],
		[cube, filters, chartDim, chartMeasure],
	);
	const tableRows = useMemo(() => (cube ? (cube.rows(filters) as Record<string, string | number>[]) : []), [cube, filters]);

	if (datasetQuery.isPending) return <div className="page muted">Loading dataset…</div>;
	if (datasetQuery.error || !dataset) {
		return (
			<div className="page">
				<p className="error">{String((datasetQuery.error as Error)?.message ?? "Dataset not found")}</p>
				<button type="button" className="btn" onClick={() => navigate({ to: "/" })}>
					← Back to datasets
				</button>
			</div>
		);
	}

	const activeDim = cube ? (chartDim ?? cube.dimensionNames[0]) : null;
	const activeMeasure = cube ? (chartMeasure ?? cube.measureNames[0]) : null;

	return (
		<div className="page">
			<div className="page-head">
				<button type="button" className="btn btn-ghost" onClick={() => navigate({ to: "/" })}>
					← Datasets
				</button>
				<div>
					<h1>{dataset.name}</h1>
					<p className="muted">
						{dataset.rowCount.toLocaleString()} rows · {dataset.schema.length} columns ·{" "}
						{fmtBytes(dataset.bytes)} parquet · from {dataset.sourceCsv} · imported {fmtWhen(dataset.importedAt)}
					</p>
				</div>
			</div>

			<section className="card">
				<div className="section-head">
					<h2>Cubes</h2>
					{dataset.cubes.length > 0 && (
						<select
							className="input select"
							value={selectedCubeId ?? ""}
							onChange={(e) => setSelectedCubeId(e.target.value || null)}
							aria-label="Active cube"
						>
							{dataset.cubes.map((c) => (
								<option key={c.id} value={c.id}>
									{c.name}
								</option>
							))}
						</select>
					)}
				</div>

				{dataset.cubes.length === 0 && <p className="muted">No cubes yet — build one below.</p>}

				{dataset.cubes.length > 0 && (
					<ul className="cube-list">
						{dataset.cubes.map((c) => (
							<li key={c.id} className={`cube-item${c.id === selectedCubeId ? " cube-item-on" : ""}`}>
								<button type="button" className="dataset-link" onClick={() => setSelectedCubeId(c.id)}>
									<span className="dataset-name">{c.name}</span>
									<span className="muted dataset-meta">
										{c.dimensions.join(" × ")} · {c.measures.map((m) => `${m.agg}(${m.column ?? "*"})`).join(", ")} ·{" "}
										{c.groupCount.toLocaleString()} groups · {fmtBytes(c.bytes)} · built {fmtWhen(c.builtAt)}
									</span>
								</button>
								<button
									type="button"
									className="btn btn-danger"
									onClick={() => {
										if (confirm(`Delete cube "${c.name}"?`)) removeCube.mutate(c.id);
									}}
								>
									Delete
								</button>
							</li>
						))}
					</ul>
				)}

				<CubeBuilder dataset={dataset} onBuilt={(id) => setSelectedCubeId(id)} />
			</section>

			{cubeQuery.isPending && selectedCubeId && <p className="muted">Loading cube…</p>}
			{cubeQuery.error && <p className="error">{String((cubeQuery.error as Error).message)}</p>}

			{cube && totals && activeDim && activeMeasure && (
				<section className="card dashboard">
					<h2>{cube.meta.name}</h2>

					<DimFilters cube={cube} filters={filters} onChange={setFilters} />

					<div className="kpi-row">
						{kpiCards(cube, totals)}
					</div>

					<div className="chart-head">
						<h3>
							{activeMeasure} by {activeDim}
						</h3>
						<div className="chart-controls">
							<select className="input select" value={activeDim} onChange={(e) => setChartDim(e.target.value)} aria-label="Chart dimension">
								{cube.dimensionNames.map((d) => (
									<option key={d} value={d}>
										{d}
									</option>
								))}
							</select>
							<select
								className="input select"
								value={activeMeasure}
								onChange={(e) => setChartMeasure(e.target.value)}
								aria-label="Chart measure"
							>
								{cube.measureNames.map((m) => (
									<option key={m} value={m}>
										{m}
									</option>
								))}
							</select>
						</div>
					</div>
					<BarChart rows={groups} measure={activeMeasure} />

					<h3>Groups</h3>
					<CubeTable cube={cube} rows={tableRows} filters={filters} />

					<details className="sql-details">
						<summary>Build SQL</summary>
						<pre>{dataset.cubes.find((c) => c.id === cube.meta.name || c.id === selectedCubeId)?.sql ?? ""}</pre>
					</details>
				</section>
			)}

			<section className="card">
				<h2>Rows</h2>
				<RowsPanel dataset={dataset} />
			</section>
		</div>
	);
}

function kpiCards(cube: SaggCube, totals: { rowCount: number; values: Record<string, number> }) {
	return (
		<>
			<div className="kpi">
				<span className="kpi-label">Groups matched</span>
				<span className="kpi-value">{totals.rowCount.toLocaleString()}</span>
			</div>
			{cube.measureNames.map((m) => (
				<div className="kpi" key={m}>
					<span className="kpi-label">{m}</span>
					<span className="kpi-value" title={fmtFull(totals.values[m])}>
						{fmtCompact(totals.values[m])}
					</span>
				</div>
			))}
		</>
	);
}

export const datasetRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/d/$datasetId",
	component: DatasetPage,
});