import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, qk, type DatasetRecord } from "../api";

interface MeasureRow {
	agg: "sum" | "avg" | "min" | "max" | "count";
	column: string;
	as: string;
}

const AGGS: MeasureRow["agg"][] = ["sum", "avg", "min", "max", "count"];
const NUMERIC_RE = /int|float|decimal|double|numeric/i;

interface CubeBuilderProps {
	dataset: DatasetRecord;
	onBuilt: (cubeId: string) => void;
}

/** Defines a new .sagg cube: dimensions × measures → GROUP BY at build time. */
export function CubeBuilder({ dataset, onBuilt }: CubeBuilderProps) {
	const queryClient = useQueryClient();
	const numericColumns = useMemo(
		() => dataset.schema.filter((s) => NUMERIC_RE.test(s.dtype)).map((s) => s.name),
		[dataset.schema],
	);
	const allColumns = useMemo(() => dataset.schema.map((s) => s.name), [dataset.schema]);

	const [name, setName] = useState(`${dataset.name} cube`);
	const [dims, setDims] = useState<Set<string>>(() => new Set(allColumns.slice(0, 2)));
	const [measures, setMeasures] = useState<MeasureRow[]>(() => [
		...(numericColumns[0] ? [{ agg: "sum" as const, column: numericColumns[0], as: "total" }] : []),
		{ agg: "count" as const, column: "", as: "rows" },
	]);

	const toggleDim = (col: string) => {
		setDims((prev) => {
			const next = new Set(prev);
			if (next.has(col)) next.delete(col);
			else next.add(col);
			return next;
		});
	};

	const updateMeasure = (idx: number, patch: Partial<MeasureRow>) => {
		setMeasures((prev) => prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)));
	};

	const build = useMutation({
		mutationFn: () =>
			api.buildCube(dataset.id, {
				name,
				dimensions: [...dims],
				measures: measures
					.filter((m) => m.as.trim())
					.map((m) => ({
						agg: m.agg,
						...(m.agg === "count" ? {} : { column: m.column }),
						as: m.as.trim(),
					})),
			}),
		onSuccess: async (result) => {
			// Await refetches so the dataset cache contains the new cube before we
			// select it — otherwise the keep-selection-valid effect races the stale list.
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: qk.cubes(dataset.id) }),
				queryClient.invalidateQueries({ queryKey: qk.dataset(dataset.id) }),
			]);
			onBuilt(result.cube.id);
		},
	});

	const error = build.error
		? build.error instanceof Error
			? build.error.message
			: String(build.error)
		: null;

	return (
		<div className="card cube-builder">
			<h3>New cube</h3>
			<label className="field">
				<span>Cube name</span>
				<input className="input" value={name} onChange={(e) => setName(e.target.value)} />
			</label>

			<div className="field">
				<span>Dimensions</span>
				<div className="chips">
					{allColumns.map((col) => (
						<button
							key={col}
							type="button"
							className={`chip${dims.has(col) ? " chip-on" : ""}`}
							aria-pressed={dims.has(col)}
							onClick={() => toggleDim(col)}
						>
							{col}
						</button>
					))}
				</div>
			</div>

			<div className="field">
				<span>Measures</span>
				{measures.map((m, idx) => (
					<div className="measure-row" key={idx}>
						<select
							className="input select"
							value={m.agg}
							onChange={(e) => updateMeasure(idx, { agg: e.target.value as MeasureRow["agg"] })}
						>
							{AGGS.map((a) => (
								<option key={a} value={a}>
									{a}
								</option>
							))}
						</select>
						{m.agg !== "count" && (
							<select
								className="input select"
								value={m.column}
								onChange={(e) => updateMeasure(idx, { column: e.target.value })}
							>
								<option value="">— column —</option>
								{numericColumns.map((c) => (
									<option key={c} value={c}>
										{c}
									</option>
								))}
							</select>
						)}
						<input
							className="input"
							placeholder="alias"
							value={m.as}
							onChange={(e) => updateMeasure(idx, { as: e.target.value })}
						/>
						<button type="button" className="btn btn-ghost" onClick={() => setMeasures((prev) => prev.filter((_, i) => i !== idx))}>
							✕
						</button>
					</div>
				))}
				<button
					type="button"
					className="btn btn-ghost"
					onClick={() =>
						setMeasures((prev) => [...prev, { agg: "sum", column: numericColumns[0] ?? "", as: `measure_${prev.length + 1}` }])
					}
				>
					+ Add measure
				</button>
			</div>

			{error && <p className="error">{error}</p>}

			<button
				type="button"
				className="btn btn-primary"
				disabled={build.isPending || dims.size === 0 || measures.every((m) => !m.as.trim())}
				onClick={() => build.mutate()}
			>
				{build.isPending ? "Building cube…" : "Build .sagg cube"}
			</button>
		</div>
	);
}