import { prepareData } from "./project-data";
import type { Dataset, PrepOptions } from "./project-data";
import { runClassification, runClustering, runRegression } from "./project-models";
import type { ClassificationResult, ClusteringResult, RegressionResult } from "./project-models";

type RunDetails = {
  featureNames: string[];
  preparationLog: string[];
  trainingRows: number;
  testRows: number;
  seed: number;
  target: string | null;
};

export type AnalysisRun = RunDetails & (
  | { task: "regression"; result: RegressionResult }
  | { task: "classification"; result: ClassificationResult }
  | { task: "clustering"; result: ClusteringResult; projection: { x: number[]; y: number[] } }
);

export type AnalysisRequest = {
  dataset: Dataset;
  predictors: string[];
  target: string | null;
  preparation: PrepOptions;
  testFraction: number;
  seed: number;
  clusters: number;
  task: AnalysisRun["task"];
};

export type AnalysisResponse = { run: AnalysisRun } | { error: string };

export function executeAnalysis(request: AnalysisRequest): AnalysisRun {
  const { dataset, predictors, target, preparation, testFraction, seed, clusters, task } = request;
  const prepared = prepareData(dataset, predictors, target, preparation, task === "clustering" ? null : testFraction, seed, task);
  const details = {
    featureNames: prepared.featureNames,
    preparationLog: prepared.log,
    trainingRows: prepared.trainX.length,
    testRows: prepared.testX.length,
    seed,
    target,
  };

  if (task === "regression") {
    const result = runRegression(prepared.trainX, prepared.trainY.map(Number), prepared.testX, prepared.testY.map(Number));
    return { ...details, task, result };
  }

  if (task === "classification") {
    const result = runClassification(prepared.trainX, prepared.trainY.map(String), prepared.testX, prepared.testY.map(String));
    return { ...details, task, result };
  }

  const result = runClustering(prepared.trainX, clusters, seed);
  const projection = {
    x: prepared.trainX.map((row) => row[0]),
    y: prepared.trainX.map((row, index) => row[1] ?? result.assignments[index] + 1),
  };
  return { ...details, task, result, projection };
}
