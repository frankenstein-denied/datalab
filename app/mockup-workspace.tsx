"use client";

import { useEffect, useRef, useState } from "react";
import { parseCsv } from "./project-data";
import type { Dataset, PrepOptions } from "./project-data";
import { AnalysisResults, MetricCards } from "./project-results";
import type { AnalysisRequest, AnalysisResponse, AnalysisRun } from "./analysis-engine";
import { sampleStudyCsv } from "./study-data";
import InstitutionMarks from "./institutions";

const steps = [
  { view: "import", label: "Import & inspect", icon: "↥" },
  { view: "prepare", label: "Prepare data", icon: "▤" },
  { view: "setup", label: "Set up analysis", icon: "▥" },
  { view: "results", label: "Results", icon: "≡" },
] as const;

type View = (typeof steps)[number]["view"];
type Task = AnalysisRun["task"];
type ImportedData = { name: string; dataset: Dataset };

const pageSize = 12;
const maxCsvBytes = 10 * 1024 * 1024;
const defaultPreparation: PrepOptions = {
  missing: "impute",
  duplicates: true,
  scale: true,
  encode: true,
  feature: "none",
  featureColumn: "",
};

const methods: Record<Task, { label: string; algorithm: string; description: string }> = {
  regression: {
    label: "Regression",
    algorithm: "Ridge linear regression",
    description: "Predict a numeric target and compare predictions with held-out values.",
  },
  classification: {
    label: "Classification",
    algorithm: "K-nearest neighbors",
    description: "Predict a category and check which labels the model confuses.",
  },
  clustering: {
    label: "Clustering",
    algorithm: "K-means++",
    description: "Group similar rows without a target column. Choose how many groups to find.",
  },
};

function DataInspection({ dataset }: { dataset: Dataset }) {
  const [page, setPage] = useState(0);
  const first = page * pageSize;
  const last = Math.min(first + pageSize, dataset.rows.length);
  const missing = dataset.columns.reduce((total, column) => total + column.missing, 0);

  return (
    <>
      <MetricCards items={[
        ["Rows", dataset.rows.length],
        ["Columns", dataset.columns.length],
        ["Missing cells", missing],
        ["Columns with gaps", dataset.columns.filter((column) => column.missing > 0).length],
      ]} />
      <div className="inspection-panels">
        <section className="panel table-panel" aria-labelledby="preview-heading">
          <header className="panel-heading">
            <div><h2 id="preview-heading">Data preview</h2><p className="muted small">Original values from the imported file</p></div>
          </header>
          <div className="table-wrap">
            <table className="number" aria-label="Dataset preview">
              <thead><tr>{dataset.columns.map(({ name }) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
              <tbody>
                {dataset.rows.slice(first, last).map((row, i) => (
                  <tr key={first + i}>
                    {row.map((value, column) => (
                      <td key={dataset.columns[column].name}>
                        {value === null ? <span className="missing-cell">Missing</span> : value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="table-end">
            <p className="muted small number" role="status">Showing {first + 1}–{last} of {dataset.rows.length} rows</p>
            <div className="pagination">
              <button className="button compact" onClick={() => setPage(page - 1)} disabled={page === 0}>Previous</button>
              <button className="button compact" onClick={() => setPage(page + 1)} disabled={last === dataset.rows.length}>Next</button>
            </div>
          </footer>
        </section>
        <section className="panel table-panel" aria-labelledby="columns-heading">
          <header className="panel-heading">
            <div><h2 id="columns-heading">Column inspection</h2><p className="muted small">Inferred types and missing counts</p></div>
          </header>
          <div className="table-wrap">
            <table className="number" aria-label="Inferred types and missing counts">
              <thead><tr><th scope="col">Column</th><th scope="col">Inferred type</th><th scope="col">Missing</th></tr></thead>
              <tbody>
                {dataset.columns.map((column) => (
                  <tr key={column.name}>
                    <th scope="row">{column.name}</th>
                    <td>{column.kind === "numeric" ? "Numeric" : "Categorical"}{column.identifier && " · Likely ID"}</td>
                    <td>{column.missing}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}

export default function MockupWorkspace() {
  const [view, setView] = useState<View>("import");
  const [imported, setImported] = useState<ImportedData | null>(null);
  const [importError, setImportError] = useState("");
  const [importing, setImporting] = useState(false);
  const [datasetRevision, setDatasetRevision] = useState(0);
  const [preparation, setPreparation] = useState(defaultPreparation);
  const [task, setTask] = useState<Task>("regression");
  const [numericClassLabels, setNumericClassLabels] = useState(false);
  const [target, setTarget] = useState("");
  const [predictors, setPredictors] = useState<string[]>([]);
  const [testPercent, setTestPercent] = useState(20);
  const [seed, setSeed] = useState("42");
  const [clusters, setClusters] = useState("3");
  const [analysisError, setAnalysisError] = useState("");
  const [run, setRun] = useState<AnalysisRun | null>(null);
  const [running, setRunning] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const analysisWorker = useRef<Worker | null>(null);
  const previousView = useRef<View>(view);
  const requestNumber = useRef(0);
  const dataset = imported?.dataset;
  const targetChoices = dataset?.columns.filter((column) => {
    if (column.identifier) return false;
    if (task === "regression") return column.kind === "numeric";
    return column.kind === "categorical" || numericClassLabels;
  }) ?? [];
  const targetIndex = dataset?.columns.findIndex((column) => column.name === target) ?? -1;
  const classCounts = new Map<string, number>();
  if (task === "classification" && dataset && targetIndex >= 0) {
    for (const row of dataset.rows) {
      const value = row[targetIndex];
      if (value !== null) {
        const label = String(value);
        classCounts.set(label, (classCounts.get(label) ?? 0) + 1);
      }
    }
  }
  const classWarning = task === "classification" && targetIndex >= 0 &&
    (classCounts.size < 2 || [...classCounts.values()].some((count) => count < 2));

  useEffect(() => () => analysisWorker.current?.terminate(), []);

  useEffect(() => {
    if (previousView.current === view) return;
    heading.current?.focus();
    previousView.current = view;
  }, [view]);

  function selectDataset(name: string, contents: string) {
    const parsed = parseCsv(contents);
    const initialTarget = parsed.columns.filter((column) => column.kind === "numeric" && !column.identifier).at(-1)?.name ?? "";
    setImported({ name, dataset: parsed });
    setDatasetRevision((revision) => revision + 1);
    setPreparation(defaultPreparation);
    setTask("regression");
    setNumericClassLabels(false);
    setTarget(initialTarget);
    setPredictors(parsed.columns.filter((column) => !column.identifier && column.name !== initialTarget).map((column) => column.name));
    setRun(null);
    setAnalysisError("");
    setImportError("");
    setView("import");
  }

  async function readFile(file: File) {
    const request = ++requestNumber.current;
    setImporting(true);
    setImportError("");
    try {
      if (!file.name.toLowerCase().endsWith(".csv")) throw new Error("Choose a file ending in .csv.");
      if (file.size > maxCsvBytes) throw new Error("Choose a CSV of 10 MB or less for this local workspace.");
      let contents: string;
      try {
        contents = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        throw new Error("Could not read this file as UTF-8. Export it as UTF-8 CSV and try again.");
      }
      if (request === requestNumber.current) selectDataset(file.name, contents);
    } catch (error) {
      if (request === requestNumber.current) setImportError(error instanceof Error ? error.message : "Could not import the file.");
    } finally {
      if (request === requestNumber.current) setImporting(false);
    }
  }

  function changeTask(next: Task) {
    if (!dataset || task === next) return;
    const targetKind = next === "regression" ? "numeric" : "categorical";
    const nextTarget = next === "clustering"
      ? ""
      : dataset.columns.filter((column) => column.kind === targetKind && !column.identifier).at(-1)?.name ?? "";
    setTask(next);
    setTarget(nextTarget);
    setPredictors(dataset.columns.filter((column) => !column.identifier && column.name !== nextTarget).map((column) => column.name));
    setAnalysisError("");
  }

  function changeTarget(next: string) {
    setTarget(next);
    setPredictors((selected) => selected.filter((name) => name !== next));
    setAnalysisError("");
  }

  function togglePredictor(name: string, checked: boolean) {
    setPredictors((selected) => checked ? [...selected, name] : selected.filter((column) => column !== name));
    setAnalysisError("");
  }

  function runAnalysis() {
    if (!dataset || analysisWorker.current) return;
    try {
      if (task !== "clustering" && target === "") throw new Error("Choose a target column.");
      if (predictors.length === 0) throw new Error("Select at least one predictor column.");
      const randomSeed = Number(seed);
      if (seed.trim() === "" || !Number.isSafeInteger(randomSeed) || randomSeed < 0 || randomSeed > 2147483647) {
        throw new Error("Enter a whole-number seed from 0 to 2,147,483,647.");
      }
      const groupCount = Number(clusters);
      if (task === "clustering" && (!Number.isInteger(groupCount) || groupCount < 2 || groupCount > 8)) {
        throw new Error("Choose between 2 and 8 clusters.");
      }
      const selectedTarget = task === "clustering" ? null : target;
      const request: AnalysisRequest = {
        dataset, predictors, target: selectedTarget, preparation, testFraction: testPercent / 100,
        seed: randomSeed, clusters: groupCount, task,
      };
      const worker = new Worker(new URL("./analysis-worker.ts", import.meta.url));
      analysisWorker.current = worker;
      worker.onmessage = (event: MessageEvent<AnalysisResponse>) => {
        if (analysisWorker.current !== worker) return;
        stopAnalysis();
        if ("error" in event.data) {
          setAnalysisError(event.data.error);
        } else {
          setRun(event.data.run);
          setView("results");
        }
      };
      worker.onerror = () => {
        if (analysisWorker.current !== worker) return;
        stopAnalysis();
        setAnalysisError("The analysis worker failed. Reload the app and try again.");
      };
      setAnalysisError("");
      setRunning(true);
      worker.postMessage(request);
    } catch (error) {
      stopAnalysis();
      setAnalysisError(error instanceof Error ? error.message : "Analysis could not finish.");
    }
  }

  function stopAnalysis() {
    analysisWorker.current?.terminate();
    analysisWorker.current = null;
    setRunning(false);
  }

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-icon" aria-hidden="true"><i /><i /><i /></span>
          <span className="brand-name">Data Lab</span>
        </div>
        <nav className="nav" aria-label="Data science workflow">
          {steps.map((step) => (
            <button
              key={step.view}
              className="nav-button"
              aria-current={view === step.view ? "page" : undefined}
              disabled={running || (!dataset && step.view !== "import")}
              onClick={() => setView(step.view)}
            >
              <span className="nav-icon" aria-hidden="true">{step.icon}</span>{step.label}
            </button>
          ))}
        </nav>
        <p className="sidebar-note">CSElec 2 · Introduction to Data Science</p>
      </aside>

      <main>
        <header className="topbar">
          <span className="dataset-label" title={imported?.name}>{imported?.name ?? "No dataset loaded"}</span>
          <InstitutionMarks />
        </header>
        <div className="content">
          {view === "import" && (
            <section aria-labelledby="import-title">
              <header className="page-intro">
                <div>
                  <h1 id="import-title" ref={heading} tabIndex={-1}>Import and inspect</h1>
                  <p className="muted">Open a CSV and check its records, column types, and missing values.</p>
                </div>
                {dataset && <button className="button primary" onClick={() => setView("prepare")}>Prepare data <span aria-hidden="true">→</span></button>}
              </header>
              <div className="panel panel-pad import-panel">
                <div>
                  <h2>CSV file</h2>
                  <p className="muted small">UTF-8 CSV with a header row · Up to 10 MB</p>
                </div>
                <div className="import-actions">
                  <input
                    type="file"
                    aria-label="Choose a CSV file"
                    accept=".csv,text/csv"
                    disabled={importing}
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      event.currentTarget.value = "";
                      if (file) void readFile(file);
                    }}
                  />
                  <button className="button compact" disabled={importing} onClick={() => selectDataset("study-habits-sample.csv", sampleStudyCsv)}>
                    Use sample dataset
                  </button>
                </div>
                {importing && <p className="muted small" role="status">Reading CSV…</p>}
                {importError && <p className="form-message" role="alert">{importError}{dataset && " The previous dataset is still open."}</p>}
              </div>
              {dataset && <DataInspection key={datasetRevision} dataset={dataset} />}
            </section>
          )}

          {view === "prepare" && dataset && (
            <section aria-labelledby="prepare-title">
              <header className="page-intro">
                <div>
                  <h1 id="prepare-title" ref={heading} tabIndex={-1}>Prepare data</h1>
                  <p className="muted">Choose cleaning and transformations for the analysis.</p>
                </div>
              </header>
              <div className="analysis-grid">
                <section className="panel panel-pad analysis-form" aria-labelledby="cleaning-heading">
                  <h2 id="cleaning-heading">Cleaning and preprocessing</h2>
                  <div className="form-field">
                    <label htmlFor="missing-policy">Missing predictor values</label>
                    <select
                      id="missing-policy" className="control" value={preparation.missing}
                      onChange={(event) => setPreparation({ ...preparation, missing: event.currentTarget.value === "drop" ? "drop" : "impute" })}
                    >
                      <option value="impute">Fill missing values</option>
                      <option value="drop">Remove affected rows</option>
                    </select>
                  </div>
                  <label className="check-option">
                    <input type="checkbox" checked={preparation.duplicates} onChange={(event) => setPreparation({ ...preparation, duplicates: event.currentTarget.checked })} />
                    <span>Remove identical rows</span>
                  </label>
                  <label className="check-option">
                    <input type="checkbox" checked={preparation.scale} onChange={(event) => setPreparation({ ...preparation, scale: event.currentTarget.checked })} />
                    <span>Standardize numeric predictors</span>
                  </label>
                  <label className="check-option">
                    <input type="checkbox" checked={preparation.encode} onChange={(event) => setPreparation({ ...preparation, encode: event.currentTarget.checked })} />
                    <span>One-hot encode categorical predictors</span>
                  </label>
                  <button className="button primary" onClick={() => setView("setup")}>Set up analysis <span aria-hidden="true">→</span></button>
                </section>
                <section className="panel panel-pad analysis-form" aria-labelledby="feature-heading">
                  <h2 id="feature-heading">Feature engineering</h2>
                  <div className="form-field">
                    <label htmlFor="feature-source">Add a squared feature</label>
                    <select
                      id="feature-source" className="control" value={preparation.featureColumn}
                      onChange={(event) => {
                        const column = event.currentTarget.value;
                        setPreparation({ ...preparation, feature: column ? "square" : "none", featureColumn: column });
                      }}
                    >
                      <option value="">No derived feature</option>
                      {dataset.columns.filter((column) => column.kind === "numeric" && !column.identifier).map(({ name }) => (
                        <option key={name} value={name}>{name}</option>
                      ))}
                    </select>
                  </div>
                  <p className="muted small">The square adds a second predictor that can capture a curved relationship. It uses a selected numeric predictor.</p>
                  <p className="muted small">Supervised runs fit fill values, category encodings, and scaling on training rows. Results list the affected rows and values.</p>
                </section>
              </div>
            </section>
          )}

          {view === "setup" && dataset && (
            <section aria-labelledby="setup-title">
              <header className="page-intro">
                <div>
                  <h1 id="setup-title" ref={heading} tabIndex={-1}>Set up analysis</h1>
                  <p className="muted">Choose a model, a target where needed, and the inputs to use.</p>
                </div>
              </header>
              <form onSubmit={(event) => { event.preventDefault(); runAnalysis(); }}>
                <fieldset className="setup-fields" disabled={running}>
                <div className="task-options" role="group" aria-label="Analysis task">
                  {(Object.keys(methods) as Task[]).map((option) => (
                    <button
                      type="button"
                      className="task-option"
                      key={option}
                      aria-pressed={task === option}
                      onClick={() => changeTask(option)}
                    >
                      <strong>{methods[option].label}</strong>
                      <span>{methods[option].description}</span>
                    </button>
                  ))}
                </div>
                <div className="analysis-grid">
                  <section className="panel panel-pad analysis-form" aria-labelledby="model-heading">
                    <h2 id="model-heading">{methods[task].algorithm}</h2>
                    {task === "clustering" ? (
                      <div className="form-field">
                        <label htmlFor="cluster-count">Number of clusters</label>
                        <input id="cluster-count" className="control" type="number" min={2} max={8} value={clusters} onChange={(event) => setClusters(event.currentTarget.value)} required />
                      </div>
                    ) : (
                      <>
                        <div className="form-field">
                          <label htmlFor="analysis-target">Target column</label>
                          <select id="analysis-target" className="control" value={target} onChange={(event) => changeTarget(event.currentTarget.value)} required>
                            <option value="">Choose a target column</option>
                            {targetChoices.map(({ name }) => <option key={name} value={name}>{name}</option>)}
                          </select>
                          {task === "classification" && (
                            <label className="check-option">
                              <input
                                type="checkbox"
                                checked={numericClassLabels}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  setNumericClassLabels(checked);
                                  if (!checked && dataset.columns[targetIndex]?.kind === "numeric") changeTarget("");
                                }}
                              />
                              <span>Treat numeric values as class labels</span>
                            </label>
                          )}
                          {targetChoices.length === 0 && <p className="muted small">No eligible target columns for this analysis.</p>}
                          {classWarning && (
                            <p className="form-message" role="status">A classification split needs at least two classes and at least two rows per class.</p>
                          )}
                        </div>
                        <div className="form-field">
                          <label htmlFor="test-percent">Training and test split</label>
                          <select id="test-percent" className="control" value={testPercent} onChange={(event) => setTestPercent(Number(event.currentTarget.value))}>
                            {[10, 20, 25, 30, 40].map((percent) => <option value={percent} key={percent}>{100 - percent}% training / {percent}% test</option>)}
                          </select>
                        </div>
                      </>
                    )}
                    <div className="form-field">
                      <label htmlFor="random-seed">Random seed</label>
                      <input id="random-seed" className="control" type="number" min={0} max={2147483647} step={1} value={seed} onChange={(event) => setSeed(event.currentTarget.value)} required />
                      <p className="muted small">Reuse the same seed and settings to reproduce a run.</p>
                    </div>
                  </section>
                  <fieldset className="panel panel-pad predictor-list">
                    <legend>Predictor columns</legend>
                    <p className="muted small">
                      Likely identifiers and the selected target are excluded.
                      {task !== "clustering" && " Choose inputs that would be known when making a prediction."}
                    </p>
                    {dataset.columns.map((column) => {
                      const reason = column.name === target ? "Target" : column.identifier ? "Likely ID" : "";
                      return (
                        <label className="check-option" key={column.name}>
                          <input
                            type="checkbox"
                            checked={predictors.includes(column.name) && !reason}
                            disabled={Boolean(reason)}
                            onChange={(event) => togglePredictor(column.name, event.currentTarget.checked)}
                          />
                          <span>{column.name}</span>
                          <span className="muted small">{reason || column.kind}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                </div>
                </fieldset>
                {analysisError && <p className="form-message" role="alert">{analysisError}</p>}
                {running && <p className="muted result-note" role="status">Preparing data and running the model…</p>}
                <div className="setup-actions">
                  {running ? (
                    <button type="button" className="button" onClick={stopAnalysis}>Cancel analysis</button>
                  ) : (
                    <>
                      <button type="button" className="button" onClick={() => setView("prepare")}>Review preparation</button>
                      <button type="submit" className="button primary">Run {methods[task].label.toLowerCase()} <span aria-hidden="true">→</span></button>
                    </>
                  )}
                </div>
              </form>
            </section>
          )}

          {view === "results" && (
            <section aria-labelledby="results-title">
              <header className="page-intro">
                <div>
                  <h1 id="results-title" ref={heading} tabIndex={-1}>Results</h1>
                  <p className="muted">{run ? methods[run.task].algorithm + " · " + (imported?.name ?? "") : "Run an analysis to see its results."}</p>
                </div>
                <button className="button" onClick={() => setView("setup")}>{run ? "Set up another run" : "Set up analysis"}</button>
              </header>
              {run && <AnalysisResults run={run} />}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
