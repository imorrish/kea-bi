import { Link, Outlet, createRootRoute } from "@tanstack/react-router";

function RootLayout() {
	return (
		<div className="app">
			<header className="topbar">
				<Link to="/" className="brand">
					<span className="brand-mark">◧</span> kea-bi
				</Link>
				<span className="tagline">CSV → Parquet lake → .sagg cubes → reports</span>
			</header>
			<main className="main">
				<Outlet />
			</main>
			<footer className="footer muted">
				Bun · @cosmkiwi/bun-polars · Hono · TanStack Router/Query/Table/Form · .sagg binary cubes
			</footer>
		</div>
	);
}

export const rootRoute = createRootRoute({ component: RootLayout });