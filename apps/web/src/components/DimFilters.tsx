import type { SaggCube } from "@kea-bi/sagg";
import type { CubeFilters } from "@kea-bi/sagg";

interface DimFiltersProps {
	cube: SaggCube;
	filters: CubeFilters;
	onChange: (next: CubeFilters) => void;
}

/**
 * Multi-select filter chips, one row per cube dimension. Selections are Sets
 * of dictionary labels; the .sagg reader applies them during its single-pass
 * scans, so filtering is as cheap as reading the binary.
 */
export function DimFilters({ cube, filters, onChange }: DimFiltersProps) {
	const dims = cube.dimensionNames;
	const active = Object.values(filters).some((v) => v != null && (v === "" || (v instanceof Set && v.size > 0)));

	const toggle = (dim: string, label: string) => {
		const current = filters[dim];
		const set = current instanceof Set ? new Set(current) : new Set<string>();
		if (set.has(label)) set.delete(label);
		else set.add(label);
		onChange({ ...filters, [dim]: set.size > 0 ? set : null });
	};

	return (
		<div className="dim-filters">
			{dims.map((dim) => {
				const values = cube.dimValues(dim);
				const selected = filters[dim] instanceof Set ? (filters[dim] as Set<string>) : null;
				return (
					<div className="dim-filter" key={dim}>
						<span className="dim-filter-name">{dim}</span>
						<div className="chips">
							{values.map((label) => (
								<button
									key={label}
									type="button"
									className={`chip${selected?.has(label) ? " chip-on" : ""}`}
									aria-pressed={selected?.has(label) ?? false}
									onClick={() => toggle(dim, label)}
								>
									{label}
								</button>
							))}
						</div>
					</div>
				);
			})}
			{active && (
				<button type="button" className="btn btn-ghost" onClick={() => onChange({})}>
					Clear filters
				</button>
			)}
		</div>
	);
}