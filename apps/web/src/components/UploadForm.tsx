import { useState } from "react";
import { useForm } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { api, qk } from "../api";

interface UploadFormProps {
	onUploaded: (datasetId: string) => void;
}

/** CSV import form (TanStack Form): pick or drop a file, optional display name, go. */
export function UploadForm({ onUploaded }: UploadFormProps) {
	const queryClient = useQueryClient();
	const [dragging, setDragging] = useState(false);
	const [submitError, setSubmitError] = useState<string | null>(null);

	const form = useForm({
		defaultValues: { name: "", file: null as File | null },
		onSubmit: async ({ value }) => {
			setSubmitError(null);
			if (!value.file) throw new Error("Choose a CSV file first");
			const record = await api.uploadDataset(value.file, value.name || undefined);
			await queryClient.invalidateQueries({ queryKey: qk.datasets });
			onUploaded(record.id);
		},
	});

	return (
		<form
			className="card upload-form"
			onSubmit={(e) => {
				e.preventDefault();
				e.stopPropagation();
				// TanStack Form re-throws errors from onSubmit — surface them instead of
				// letting them die as unhandled rejections.
				form.handleSubmit().catch((err: unknown) =>
					setSubmitError(err instanceof Error ? err.message : String(err)),
				);
			}}
		>
			<h2>Import a CSV</h2>
			<p className="muted">
				The file is streamed through bun-polars into a zstd Parquet lake file, ready to be aggregated into
				.sagg cubes.
			</p>

			<form.Field name="file">
				{(field) => (
					<label
						className={`file-drop${dragging ? " dragging" : ""}`}
						onDragOver={(e) => {
							e.preventDefault();
							setDragging(true);
						}}
						onDragLeave={() => setDragging(false)}
						onDrop={(e) => {
							e.preventDefault();
							setDragging(false);
							const file = e.dataTransfer.files?.[0];
							if (file) field.handleChange(file);
						}}
					>
						<input
							type="file"
							accept=".csv,text/csv"
							onChange={(e) => field.handleChange(e.target.files?.[0] ?? null)}
						/>
						<span>
							{field.state.value ? field.state.value.name : "Choose a .csv file — or drop one here"}
						</span>
					</label>
				)}
			</form.Field>

			<form.Field name="name">
				{(field) => (
					<label className="field">
						<span>Dataset name (optional)</span>
						<input
							className="input"
							placeholder="e.g. 2026 sales"
							value={field.state.value}
							onChange={(e) => field.handleChange(e.target.value)}
							onBlur={field.handleBlur}
						/>
					</label>
				)}
			</form.Field>

			<form.Subscribe>
				{(state) => (
					<button className="btn btn-primary" type="submit" disabled={state.isSubmitting}>
						{state.isSubmitting ? "Importing…" : "Import to lake"}
					</button>
				)}
			</form.Subscribe>

			{submitError && <p className="error">{submitError}</p>}
		</form>
	);
}