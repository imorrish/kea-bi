import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createRoute, useNavigate } from "@tanstack/react-router";
import { api, qk } from "../api";
import { rootRoute } from "./root";
import { UploadForm } from "../components/UploadForm";
import { fmtBytes, fmtWhen } from "../lib/format";
import { evictCube } from "../lib/cube-cache";

function DatasetsPage() {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const datasetsQuery = useQuery({ queryKey: qk.datasets, queryFn: api.listDatasets });

	const removeDataset = useMutation({
		mutationFn: (id: string) => api.deleteDataset(id),
		onSuccess: (_res, id) => {
			evictCube(id);
			void queryClient.invalidateQueries({ queryKey: qk.datasets });
		},
	});

	const datasets = datasetsQuery.data?.datasets ?? [];

	return (
		<div className="page">
			<section className="grid-2">
				<UploadForm onUploaded={(id) => navigate({ to: "/d/$datasetId", params: { datasetId: id } })} />

				<div className="card">
					<h2>Datasets</h2>
					{datasetsQuery.isPending && <p className="muted">Loading…</p>}
					{datasetsQuery.error && <p className="error">{String((datasetsQuery.error as Error).message)}</p>}
					{datasets.length === 0 && !datasetsQuery.isPending && (
						<p className="muted">No datasets yet — import a CSV to get started.</p>
					)}
					<ul className="dataset-list">
						{datasets.map((ds) => (
							<li key={ds.id} className="dataset-item">
								<button type="button" className="dataset-link" onClick={() => navigate({ to: "/d/$datasetId", params: { datasetId: ds.id } })}>
									<span className="dataset-name">{ds.name}</span>
									<span className="muted dataset-meta">
										{ds.rowCount.toLocaleString()} rows · {ds.schema.length} cols · {ds.cubes.length} cube
										{ds.cubes.length === 1 ? "" : "s"} · {fmtBytes(ds.bytes)} parquet
									</span>
									<span className="muted dataset-meta">imported {fmtWhen(ds.importedAt)}</span>
								</button>
								<button
									type="button"
									className="btn btn-danger"
									onClick={() => {
										if (confirm(`Delete "${ds.name}" and its cubes?`)) removeDataset.mutate(ds.id);
									}}
								>
									Delete
								</button>
							</li>
						))}
					</ul>
				</div>
			</section>
		</div>
	);
}

export const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: DatasetsPage });