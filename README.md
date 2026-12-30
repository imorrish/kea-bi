# kea-bi

Local-first reporting BI. Import a CSV, and it becomes a **Parquet data lake**, then **`.sagg` binary aggregate cubes**, served to a **TanStack-powered reporting UI** — all on Bun with the CosmKiwi stack.

```
CSV ──bun-polars──▶ Parquet lake (zstd) ──GROUP BY──▶ .sagg binary cubes ──▶ TanStack reports
```

## Stack

| Layer | Tech |
|---|---|
| Runtime | Bun ≥ 1.5 (workspaces monorepo) |
| Data processing | [@cosmkiwi/bun-polars](https://www.npmjs.com/package/@cosmkiwi/bun-polars) — Polars for TypeScript: CSV scan, Parquet sink, SQL aggregation |
| Storage | Parquet (zstd) lake + `.sagg` binary cubes, content-hashed manifest |
| API | Hono |
| UI | TanStack Router · Query · Table v9 · Form (Vite + React 19) |
| Cube format | `.sagg` — generalized sibling of wellies' `SpatialAggregateCube` |

The pipeline follows the architecture of **Kea** (CosmKiwi's spatial ELT and declarative DAG engine): partitioned Parquet lakes feeding binary cubes for fast, dependency-free reporting.

## Layout

```
kea-bi/
├── apps/
│   ├── server/        # Hono API: import, lake queries, cube build/serve, manifest
│   └── web/           # Vite + React + TanStack reporting UI (proxies /api → :3001)
├── packages/
│   ├── sagg/          # .sagg writer + reader (isomorphic, zero dependencies)
│   └── kea/           # ELT pipeline: csvToParquet, lake queries, cube builder
├── samples/
│   └── sales.csv      # 2 500-row demo dataset (seed 42)
└── data/              # runtime lake + cubes (gitignored; KEA_DATA_DIR overrides)
```

## Quickstart

```sh
bun install

# Terminal 1 — API on http://localhost:3001
cd apps/server && bun src/index.ts

# Terminal 2 — UI on http://localhost:5173
cd apps/web && bun run dev
```

Open <http://localhost:5173>, import `samples/sales.csv` (or your own CSV), build a cube from dimensions × measures, and report: KPI cards, bar charts, a sortable/filterable TanStack Table v9 grid, dimension chip filters, and a server-paginated raw rows browser.

## Pipeline

1. **Import** — `POST /api/datasets` (multipart CSV) streams through `LazyFrame.scanCsv` into a zstd Parquet file under `data/lake/`. Schema, row count and byte size are recorded in the catalog and the content-hashed manifest.
2. **Cube** — `POST /api/datasets/:id/cubes` with `{ dimensions, measures }` runs a Polars SQL `GROUP BY` and packs the result into a `.sagg` binary plus sidecar JSON under `data/cubes/`. Measures are `sum`/`avg`/`min`/`max`/`count` over any numeric column.
3. **Report** — the UI fetches the cube binary (typically a few hundred KB) and decodes it with the `SaggCube` reader. Filtering, re-aggregation, totals and the table grid all run client-side over the fixed-stride buffer — no server round-trip per interaction.

## The `.sagg` format

A compact, fixed-stride aggregate cube:

- **16-byte header** — magic `SAGG` (4 B), version `u16`, row stride `u16`, row count `u32`
- **Rows** from byte 16, fixed stride: dimensions as `u16` dictionary keys, measures as `f64`/`u32`
- **Sidecar JSON** — per-dimension string dictionaries (key `0` = `(blank)`), measure definitions, and a byte-level layout (offset + type per field)

The reader (`packages/sagg`) is single-pass `DataView` scanning with dictionary-resolved labels — identical code runs in Bun and the browser, with zero dependencies. `groupBy` supports filters, secondary splits and share-of-total percentages, mirroring wellies' cube contract.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness |
| GET | `/api/datasets` | List datasets |
| POST | `/api/datasets` | Import CSV (multipart) → Parquet lake |
| GET | `/api/datasets/:id` | Dataset record + cubes |
| GET | `/api/datasets/:id/rows` | Paginated lake browser (`search`, `sortBy`, `sortDir`, `limit`, `offset`) |
| GET | `/api/datasets/:id/values/:column` | Distinct values for a column |
| DELETE | `/api/datasets/:id` | Remove dataset and its artifacts |
| POST | `/api/datasets/:id/cubes` | Build a `.sagg` cube |
| GET | `/api/cubes/:id/meta` | Cube meta (dataset, record, `SaggMeta`) |
| GET | `/api/cubes/:id/data` | Raw `.sagg` binary |
| DELETE | `/api/cubes/:id` | Remove cube |
| GET | `/api/manifest` | Content-hashed artifact registry |

## Tests

```sh
bun test packages/sagg packages/kea
```

13 tests cover writer/reader round-trips (magic, stride, dictionaries, filters, `groupBy` splits, totals), CSV→Parquet schema and row counts, pagination/search/sort against the lake, distinct values, and cube builds cross-checked against naive recomputation from the source CSV.

## Notes

- **Kea is not publicly released.** This project implements the same architecture — Parquet lake + binary cubes — with a Kea-style pipeline (`packages/kea`) and a generalized `.sagg` format; the public `wellies` repo (CosmKiwi) is the reference for the binary layout.
- **SQL hardening**: identifiers are regex-validated, measure expressions are restricted to arithmetic over known columns, and user values go through bind parameters.
- **Artifacts** are sha256-hashed in `data/manifest.json` (wellies' manifest pattern), so rebuilds are traceable and orphans detectable.
- Server env: `KEA_DATA_DIR` overrides the data root, `PORT` (default `3001`) sets the API port.