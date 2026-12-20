import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv, prepareData } from "../app/project-data.ts";
import { runClassification, runClustering, runRegression } from "../app/project-models.ts";

const options = {
  missing: "impute",
  duplicates: true,
  scale: true,
  encode: true,
  feature: "none",
  featureColumn: "",
};

test("CSV inspection preserves quoted fields and counts missing values", () => {
  const dataset = parseCsv('id,value,label\r\n001,2,"A, B"\r\n002,,C\r\n');
  assert.deepEqual(dataset.rows, [["001", 2, "A, B"], ["002", null, "C"]]);
  assert.deepEqual(dataset.columns.map(({ kind, missing }) => [kind, missing]), [
    ["categorical", 0],
    ["numeric", 1],
    ["categorical", 0],
  ]);
  assert.throws(() => parseCsv("a,b\n1,2,3"));
});

test("regression predicts held-out linear values and reports both measures", () => {
  const rows = Array.from({ length: 24 }, (_, x) => x + "," + (3 * x + 2));
  const dataset = parseCsv(["x,target", ...rows, rows[0]].join("\n"));
  const prepared = prepareData(dataset, ["x"], "target", options, 0.25, 42, "regression");
  assert.equal(prepared.trainX.length + prepared.testX.length, 24);
  const result = runRegression(prepared.trainX, prepared.trainY, prepared.testX, prepared.testY);
  assert.ok(result.mae < 0.2);
  assert.ok(result.r2 > 0.99);
});

test("classification includes each class in held-out results", () => {
  const rows = Array.from({ length: 8 }, (_, i) => [i + ",A", (i + 100) + ",B"]).flat();
  const dataset = parseCsv(["feature,label", ...rows].join("\n"));
  const prepared = prepareData(dataset, ["feature"], "label", options, 0.25, 42, "classification");
  const result = runClassification(prepared.trainX, prepared.trainY, prepared.testX, prepared.testY);
  assert.equal(result.accuracy, 1);
  assert.deepEqual(result.labels, ["A", "B"]);
  assert.deepEqual(result.matrix, [[2, 0], [0, 2]]);
  const rareClass = parseCsv("feature,label\n1,A\n2,A\n3,A\n4,B");
  assert.throws(() => prepareData(rareClass, ["feature"], "label", options, 0.25, 42, "classification"));
});

test("held-out categories do not increase the fitted feature count", () => {
  const rows = Array.from({ length: 16 }, (_, i) => i + ",Category " + i + "," + (i + 2));
  const dataset = parseCsv(["value,category,target", ...rows].join("\n"));
  const { trainX, testX, featureNames } = prepareData(
    dataset, ["value", "category"], "target", options, 0.25, 42, "regression",
  );
  assert.equal(featureNames.length, trainX.length + 1);
  assert.ok(Math.abs(trainX.reduce((sum, row) => sum + row[0], 0) / trainX.length) < 1e-10);
  assert.ok(testX.every((row) => row.slice(1).every((indicator) => indicator === 0)));
});

test("clustering uses every eligible row and returns reproducible group sizes", () => {
  const dataset = parseCsv("x,y\n0,0\n1,1\n0,1\n1,0\n10,10\n11,11\n10,11\n11,10");
  const prepared = prepareData(dataset, ["x", "y"], null, options, null, 42, "clustering");
  assert.equal(prepared.trainX.length, 8);
  assert.equal(prepared.testX.length, 0);
  const result = runClustering(prepared.trainX, 2, 42);
  assert.deepEqual(result.sizes, [4, 4]);
  assert.deepEqual(runClustering(prepared.trainX, 2, 42), result);
});
