import type { AnalysisRun } from "./analysis-engine";
import type { ClassificationResult } from "./project-models";

const formatNumber = new Intl.NumberFormat("en", { maximumFractionDigits: 4 });
const formatPercent = new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 });
const colors = ["#5638be", "#16836c", "#bd5426", "#2765b3", "#a43a77", "#6f7622", "#633224", "#25494a"];

export function MetricCards({ items }: { items: ReadonlyArray<readonly [string, string | number]> }) {
  return (
    <dl className="metrics">
      {items.map(([label, value]) => (
        <div className="metric" key={label}>
          <dt>{label}</dt>
          <dd className="number">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function extent(values: readonly number[]): [number, number] {
  let minimum = Infinity;
  let maximum = -Infinity;
  for (const value of values) {
    minimum = Math.min(minimum, value);
    maximum = Math.max(maximum, value);
  }
  if (minimum === maximum) {
    const padding = Math.max(1, Math.abs(minimum) * 0.05);
    return [minimum - padding, maximum + padding];
  }
  return [minimum, maximum];
}

function position(value: number, [minimum, maximum]: [number, number]) {
  return 5 + 90 * ((value / 2 - minimum / 2) / (maximum / 2 - minimum / 2));
}

function ScatterPlot({
  title,
  xLabel,
  yLabel,
  x,
  y,
  groups,
  diagonal = false,
}: {
  title: string;
  xLabel: string;
  yLabel: string;
  x: readonly number[];
  y: readonly number[];
  groups?: readonly number[];
  diagonal?: boolean;
}) {
  const xRange = extent(diagonal ? [...x, ...y] : x);
  const yRange = diagonal ? xRange : extent(y);
  const visibleCount = Math.min(x.length, 500);

  return (
    <figure className="panel panel-pad result-figure">
      <figcaption>
        <h2>{title}</h2>
        <p className="muted small">
          {visibleCount === x.length
            ? visibleCount + " points"
            : "First " + visibleCount + " of " + x.length + " points"}
          {diagonal && " · The diagonal marks a perfect prediction"}
        </p>
      </figcaption>
      <div className="axis-title">{yLabel}</div>
      <div className="chart-grid" role="img" aria-label={title + ". Horizontal axis: " + xLabel + ". Vertical axis: " + yLabel + "."}>
        <div className="scatter-ticks muted number" aria-hidden="true">
          <span>{formatNumber.format(yRange[1])}</span><span>{formatNumber.format(yRange[0])}</span>
        </div>
        <div className={diagonal ? "scatter-plot diagonal" : "scatter-plot"} aria-hidden="true">
          {x.slice(0, visibleCount).map((value, index) => {
            const group = groups?.[index];
            return (
              <span
                className="scatter-point"
                key={index}
                title={formatNumber.format(value) + ", " + formatNumber.format(y[index]) +
                  (group === undefined ? "" : " · Cluster " + (group + 1))}
                style={{
                  left: position(value, xRange) + "%",
                  bottom: position(y[index], yRange) + "%",
                  backgroundColor: group === undefined ? colors[0] : colors[group % colors.length],
                }}
              />
            );
          })}
        </div>
        <div className="scatter-x-ticks muted number" aria-hidden="true">
          <span>{formatNumber.format(xRange[0])}</span><span>{formatNumber.format(xRange[1])}</span>
        </div>
        <div className="scatter-x-label axis-title">{xLabel}</div>
      </div>
    </figure>
  );
}

function ClassificationCharts({ result }: { result: ClassificationResult }) {
  return (
    <div className="panels results-panels">
      <figure className="panel panel-pad result-figure">
        <figcaption>
          <h2>Confusion matrix</h2>
          <p className="muted small">Rows are actual labels. Columns are predicted labels.</p>
        </figcaption>
        <div className="table-wrap">
          <table className="matrix number" aria-label="Confusion matrix">
            <thead>
              <tr><th scope="col">Actual ↓ / Predicted →</th>{result.labels.map((label) => <th scope="col" key={label}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {result.matrix.map((row, index) => {
                const total = row.reduce((sum, count) => sum + count, 0);
                return (
                  <tr key={result.labels[index]}>
                    <th scope="row">{result.labels[index]}</th>
                    {row.map((count, column) => (
                      <td
                        key={result.labels[column]}
                        className={index === column ? "matrix-match" : ""}
                        style={{ backgroundColor: "rgba(100, 69, 211, " + (total ? 0.36 * count / total : 0) + ")" }}
                      >{count}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </figure>
      <figure className="panel panel-pad result-figure">
        <figcaption>
          <h2>Recall by class</h2>
          <p className="muted small">Share of each actual class identified correctly</p>
        </figcaption>
        <ul className="bar-list">
          {result.matrix.map((row, index) => {
            const total = row.reduce((sum, count) => sum + count, 0);
            const recall = total ? row[index] / total : 0;
            return (
              <li key={result.labels[index]}>
                <span>{result.labels[index]}</span><span>{formatPercent.format(recall)}</span>
                <div className="bar-track"><span style={{ width: recall * 100 + "%" }} /></div>
              </li>
            );
          })}
        </ul>
      </figure>
    </div>
  );
}

export function AnalysisResults({ run }: { run: AnalysisRun }) {
  const { result, task, target, featureNames, trainingRows, testRows } = run;

  return (
    <>
      {task === "regression" && (
        <>
          <MetricCards items={[
            ["Mean absolute error", formatNumber.format(result.mae)],
            ["R²", result.r2 === null ? "Undefined" : formatNumber.format(result.r2)],
            ["Training rows", trainingRows],
            ["Test rows", testRows],
          ]} />
          <ScatterPlot
            title="Actual versus predicted"
            xLabel={"Actual " + target}
            yLabel={"Predicted " + target}
            x={result.actual}
            y={result.predicted}
            diagonal
          />
          <p className="muted result-note">
            Mean absolute error is in target units. {result.r2 === null
              ? "R² is undefined when the held-out target has no variation."
              : "R² can be negative when the model underperforms the mean baseline."}
          </p>
        </>
      )}

      {task === "classification" && (
        <>
          <MetricCards items={[
            ["Held-out accuracy", formatPercent.format(result.accuracy)],
            ["Classes", result.labels.length],
            ["Training rows", trainingRows],
            ["Test rows", testRows],
          ]} />
          <ClassificationCharts result={result} />
          <p className="muted result-note">Accuracy can hide poor performance on a rare class. Check its recall and test count.</p>
        </>
      )}

      {task === "clustering" && (
        <>
          <MetricCards items={[
            ["Clusters", result.sizes.length],
            ["Rows grouped", trainingRows],
            ["Features", featureNames.length],
            ["Within-cluster sum of squares", formatNumber.format(result.inertia)],
          ]} />
          <div className="panels results-panels">
            <ScatterPlot
              title="Cluster projection"
              xLabel={featureNames[0]}
              yLabel={featureNames[1] ?? "Cluster"}
              x={run.projection.x}
              y={run.projection.y}
              groups={result.assignments}
            />
            <figure className="panel panel-pad result-figure">
              <figcaption><h2>Cluster sizes</h2><p className="muted small">Number of rows assigned to each group</p></figcaption>
              <ul className="bar-list">
                {result.sizes.map((size, index) => (
                  <li key={index}>
                    <span>Cluster {index + 1}</span><span>{size}</span>
                    <div className="bar-track"><span style={{ width: size / trainingRows * 100 + "%", backgroundColor: colors[index % colors.length] }} /></div>
                  </li>
                ))}
              </ul>
            </figure>
          </div>
          <p className="muted result-note">
            K-means groups nearby rows in the prepared feature space. A two-axis view can hide separation in other features.
          </p>
        </>
      )}

      <section className="panel panel-pad result-log" aria-labelledby="run-details">
        <h2 id="run-details">Preparation and run details</h2>
        <p className="muted small">
          Seed {run.seed} · {featureNames.length} model features{target && " · Target: " + target}
        </p>
        <ul>{run.preparationLog.map((entry, index) => <li key={index}>{entry}</li>)}</ul>
        {task !== "clustering" && (
          <p className="muted small">Random holdouts assume independent rows. Grouped or time-ordered data needs a split that respects its structure.</p>
        )}
      </section>
    </>
  );
}
