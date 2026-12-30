// Smoke test: native lib load + CSV read + Parquet sink + SQL round-trip.
import { DataFrame, LazyFrame, smokeTest } from "@cosmkiwi/bun-polars";
import { writeFileSync, mkdirSync } from "node:fs";

smokeTest();
console.log("smoke OK");

mkdirSync("/tmp/keabi-smoke", { recursive: true });
writeFileSync(
	"/tmp/keabi-smoke/t.csv",
	"name,qty,price\nwidget,3,9.5\ngadget,7,2.25\nwidget,2,9.5\n",
);

{
	using df = DataFrame.readCsv("/tmp/keabi-smoke/t.csv");
	console.log("height", df.height, "cols", df.columns, "schema", JSON.stringify(df.schema));
	const grouped = df.sql(
		`SELECT name, SUM(qty * price) AS revenue, COUNT(*) AS n FROM t GROUP BY name ORDER BY name`,
		{ t: df },
	);
	console.log("rows", JSON.stringify(grouped.toRows()));
	grouped.writeParquet("/tmp/keabi-smoke/t.parquet", { compression: "zstd" });
}

{
	using lf = LazyFrame.scanParquet("/tmp/keabi-smoke/t.parquet");
	console.log("parquet schema", JSON.stringify(lf.schema));
	using df = lf.sql(`SELECT name, SUM(revenue) AS q FROM t GROUP BY name ORDER BY name`, { t: lf }).collect();
	console.log("re-read", JSON.stringify(df.toRows()));
}
console.log("ALL OK");