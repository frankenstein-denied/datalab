export type Cell = number | string | null;

export type Dataset = {
  columns: {
    name: string;
    kind: "numeric" | "categorical";
    missing: number;
    identifier: boolean;
  }[];
  rows: Cell[][];
};

export type PrepOptions = {
  missing: "impute" | "drop";
  duplicates: boolean;
  scale: boolean;
  encode: boolean;
  feature: "none" | "square";
  featureColumn: string;
};

export type PreparedData = {
  trainX: number[][];
  testX: number[][];
  trainY: Cell[];
  testY: Cell[];
  featureNames: string[];
  log: string[];
};

type Task = "regression" | "classification" | "clustering";
type CsvRecord = { line: number; fields: string[] };
type Column = Dataset["columns"][number];
type Split = { train: Cell[][]; test: Cell[][] };

const numericToken = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function readRecords(text: string): CsvRecord[] {
  const content = text.replace(/^\uFEFF/, "");
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = "";
  let line = 1;
  let recordLine = 1;
  let state: "unquoted" | "quoted" | "closed" = "unquoted";

  function finishField() {
    fields.push(field.trim());
    field = "";
    state = "unquoted";
  }

  function finishRecord(stateAtEnd: string) {
    if (fields.length > 0 || field.trim() || stateAtEnd === "closed") {
      finishField();
      records.push({ line: recordLine, fields });
    }
    fields = [];
    field = "";
    state = "unquoted";
  }

  for (let index = 0; index < content.length; index++) {
    const character = content[index];
    const newline = character === "\r" || character === "\n";

    if (state === "quoted") {
      if (character === '"') {
        if (content[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          state = "closed";
        }
      } else {
        field += newline ? "\n" : character;
      }
    } else if (newline) {
      finishRecord(state);
    } else if (character === ",") {
      finishField();
    } else if (state === "closed") {
      if (!/[ \t]/.test(character)) {
        throw new Error("Unexpected character after a closing quote on line " + line + ".");
      }
    } else if (character === '"') {
      if (field.trim()) {
        throw new Error("Unexpected quote inside an unquoted field on line " + line + ".");
      }
      field = "";
      state = "quoted";
    } else {
      field += character;
    }

    if (newline) {
      if (character === "\r" && content[index + 1] === "\n") index++;
      line++;
      if (state !== "quoted") recordLine = line;
    }
  }

  if (state === "quoted") {
    throw new Error("Unclosed quoted field in the record starting on line " + recordLine + ".");
  }
  finishRecord(state);
  return records;
}

function isIdentifier(name: string): boolean {
  const normalized = name
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return /(?:^| )(?:id|uuid|identifier)(?: |$)/.test(normalized)
    || /^(?:index|row number|record number|unnamed 0)$/.test(normalized);
}

export function parseCsv(text: string): Dataset {
  const [header, ...records] = readRecords(text);
  if (!header) throw new Error("The CSV is empty. Include a header and at least one data row.");
  const names = header.fields;
  const seen = new Set<string>();
  for (const [index, name] of names.entries()) {
    if (!name) throw new Error("CSV column " + (index + 1) + " needs a header name.");
    if (seen.has(name)) throw new Error('The CSV repeats the header "' + name + '".');
    seen.add(name);
  }
  if (records.length === 0) throw new Error("The CSV has a header but no data rows.");

  for (const record of records) {
    if (record.fields.length !== names.length) {
      throw new Error(
        "CSV line " + record.line + " has " + record.fields.length
          + " fields. The header defines " + names.length + " columns.",
      );
    }
  }

  const columns = names.map((name, index): Column => {
    let missing = 0;
    let numeric = true;
    const identifier = isIdentifier(name);
    for (const { fields } of records) {
      const value = fields[index];
      if (value === "") {
        missing++;
      } else if (!numericToken.test(value) || !Number.isFinite(Number(value))
        || (identifier && /^[+-]?0\d/.test(value))) {
        numeric = false;
      }
    }
    return {
      name,
      kind: numeric && missing < records.length ? "numeric" : "categorical",
      missing,
      identifier,
    };
  });

  const rows = records.map(({ fields }) => fields.map((value, index) => {
    if (value === "") return null;
    return columns[index].kind === "numeric" ? Number(value) : value;
  }));
  return { columns, rows };
}

function shuffled<T>(items: T[], seed: number): T[] {
  const result = items.slice();
  let state = seed >>> 0;
  for (let index = result.length - 1; index > 0; index--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const other = Math.floor(state / 4294967296 * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

function splitRows(
  rows: Cell[][],
  target: number,
  task: Task,
  testFraction: number | null,
  seed: number,
  log: string[],
): Split {
  if (testFraction !== null && (!Number.isFinite(testFraction)
    || testFraction <= 0 || testFraction >= 1)) {
    throw new Error("Choose a test fraction between 0 and 1.");
  }

  if (task !== "classification") {
    if (testFraction === null) return { train: rows, test: [] };
    if (rows.length < 3) throw new Error("A regression split needs at least two training rows and one test row.");
    const ordered = shuffled(rows, seed);
    const testSize = Math.max(1, Math.min(rows.length - 2, Math.round(rows.length * testFraction)));
    return { train: ordered.slice(testSize), test: ordered.slice(0, testSize) };
  }

  const byClass = new Map<Cell, Cell[][]>();
  for (const row of rows) {
    const label = row[target];
    const existing = byClass.get(label);
    if (existing) existing.push(row);
    else byClass.set(label, [row]);
  }
  if (byClass.size < 2) throw new Error("Classification needs at least two target classes.");
  const groups = [...byClass.entries()];
  log.push("Target classes after cleaning: " + groups.map(([label, group]) =>
    JSON.stringify(label) + " (" + group.length + ")").join(", ") + ".");
  if (testFraction === null) return { train: rows, test: [] };

  const tooSmall = groups.filter(([, group]) => group.length < 2);
  if (tooSmall.length > 0) {
    throw new Error("A stratified split needs at least two rows per class. Add rows for "
      + tooSmall.map(([label]) => JSON.stringify(label)).join(", ") + ".");
  }

  // Reserve one row per class in each set and allocate the remaining test
  // rows in proportion to the class sizes.
  const requestedSize = Math.round(rows.length * testFraction);
  const testSize = Math.max(groups.length, Math.min(rows.length - groups.length, requestedSize));
  const available = rows.length - 2 * groups.length;
  const needed = testSize - groups.length;
  const allocations = groups.map(([, group], index) => {
    const quota = available > 0 ? (group.length - 2) * needed / available : 0;
    return {
      group: shuffled(group, seed + index),
      index,
      count: 1 + Math.floor(quota),
      remainder: quota - Math.floor(quota),
    };
  });
  const allocated = allocations.reduce((sum, group) => sum + group.count, 0);
  const candidates = allocations.filter(({ group, count }) => count < group.length - 1);
  candidates.sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const group of candidates.slice(0, testSize - allocated)) group.count++;
  if (requestedSize !== testSize) {
    log.push("The test row count was adjusted from " + requestedSize + " to " + testSize
      + " so every class appears in both sets.");
  }

  const train = allocations.flatMap(({ group, count }) => group.slice(count));
  const test = allocations.flatMap(({ group, count }) => group.slice(0, count));
  return { train: shuffled(train, seed), test: shuffled(test, seed + 1) };
}

function average(values: number[]): number {
  const max = values.reduce((largest, value) => Math.max(largest, Math.abs(value)), 0);
  if (max === 0) return 0;
  const normalizedSum = values.reduce((sum, value) => sum + value / max, 0);
  return (normalizedSum / values.length) * max;
}

function standardize(
  train: number[],
  test: number[],
  name: string,
  constant: string[],
): [number[], number[]] {
  const max = train.reduce((largest, value) => Math.max(largest, Math.abs(value)), 0) || 1;
  const normalized = train.map(value => value / max);
  const mean = average(normalized);
  const variance = average(normalized.map(value => (value - mean) ** 2));
  const spread = Math.sqrt(variance);
  if (spread === 0) {
    constant.push(name);
    return [train.map(() => 0), test.map(() => 0)];
  }
  const scale = (value: number) => (value / max - mean) / spread;
  return [train.map(scale), test.map(scale)];
}

export function prepareData(
  dataset: Dataset,
  predictors: string[],
  target: string | null,
  options: PrepOptions,
  testFraction: number | null,
  seed: number,
  task: Task,
): PreparedData {
  if (!Number.isSafeInteger(seed)) throw new Error("Enter a whole number for the split seed.");
  const log: string[] = [];
  const fraction = task === "clustering" ? null : testFraction;
  const indicesByName = new Map(dataset.columns.map((column, index) => [column.name, index]));
  let targetIndex = -1;
  if (task !== "clustering") {
    if (target === null || !indicesByName.has(target)) throw new Error("Choose a target column.");
    targetIndex = indicesByName.get(target)!;
    if (task === "regression" && dataset.columns[targetIndex].kind !== "numeric") {
      throw new Error("Regression requires a numeric target column.");
    }
  }

  const ignored: string[] = [];
  const selected: { index: number; column: Column }[] = [];
  for (const name of new Set(predictors)) {
    const index = indicesByName.get(name);
    if (index === undefined) throw new Error('Unknown predictor "' + name + '".');
    const column = dataset.columns[index];
    if (index === targetIndex || column.identifier) {
      ignored.push(name);
    } else {
      selected.push({ index, column });
    }
  }
  if (ignored.length) log.push("Excluded target or identifier predictors: " + ignored.join(", ") + ".");
  if (selected.length === 0) throw new Error("Choose at least one predictor besides the target and identifier columns.");

  const engineered = options.feature === "square";
  if (engineered && !selected.some(({ column }) =>
    column.name === options.featureColumn && column.kind === "numeric")) {
    throw new Error("Choose a selected numeric predictor to square.");
  }
  const categorical = selected.filter(({ column }) => column.kind === "categorical");
  if (!options.encode && categorical.length > 0) {
    throw new Error("Enable categorical encoding or deselect: "
      + categorical.map(({ column }) => column.name).join(", ") + ".");
  }

  let rows = dataset.rows;
  if (options.duplicates) {
    const seen = new Set<string>();
    rows = rows.filter(row => {
      const key = JSON.stringify(row);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    log.push("Removed " + (dataset.rows.length - rows.length) + " exact duplicate rows before splitting.");
  } else {
    log.push(fraction === null
      ? "Kept duplicate rows."
      : "Duplicate removal is off. Repeated rows can occur across the train and test sets.");
  }

  if (targetIndex !== -1) {
    const before = rows.length;
    rows = rows.filter(row => row[targetIndex] !== null);
    log.push("Dropped " + (before - rows.length) + " rows with a missing target.");
  }
  if (options.missing === "drop") {
    const before = rows.length;
    rows = rows.filter(row => selected.every(({ index }) => row[index] !== null));
    log.push("Dropped " + (before - rows.length) + " rows with missing predictors.");
  }
  if (rows.length < 2) throw new Error("At least two usable rows are required after cleaning.");

  const { train, test } = splitRows(rows, targetIndex, task, fraction, seed, log);
  log.push(fraction === null
    ? "Fitted preparation on all " + train.length + " usable rows."
    : "Split before fitting transformations. Training rows " + train.length
      + ", test rows " + test.length + ", seed " + seed + ".");

  const trainX = train.map((): number[] => []);
  const testX = test.map((): number[] => []);
  const featureNames: string[] = [];
  const usedNames = new Set<string>();
  const constant: string[] = [];
  let imputedTrain = 0;
  let imputedTest = 0;
  let unknownLevels = 0;
  let numericFeatures = 0;
  let encodedFeatures = 0;

  function appendFeature(name: string, trainValues: number[], testValues: number[], numeric: boolean) {
    let uniqueName = name;
    for (let suffix = 2; usedNames.has(uniqueName); suffix++) {
      uniqueName = name + " (" + suffix + ")";
    }
    usedNames.add(uniqueName);
    featureNames.push(uniqueName);
    if (numeric) {
      numericFeatures++;
      if (options.scale) {
        [trainValues, testValues] = standardize(trainValues, testValues, uniqueName, constant);
      }
    }
    if (trainValues.some(value => !Number.isFinite(value))
      || testValues.some(value => !Number.isFinite(value))) {
      throw new Error('Values in "' + uniqueName + '" exceed the supported numeric range.');
    }
    trainValues.forEach((value, index) => trainX[index].push(value));
    testValues.forEach((value, index) => testX[index].push(value));
  }

  for (const { column, index } of selected) {
    const trainValues = train.map(row => row[index]);
    const testValues = test.map(row => row[index]);
    const present = trainValues.filter(value => value !== null);
    if (present.length === 0) {
      throw new Error('Training rows have no observed values for "' + column.name
        + '". Change the split or deselect this column.');
    }
    imputedTrain += trainValues.length - present.length;
    imputedTest += testValues.filter(value => value === null).length;

    if (column.kind === "numeric") {
      const mean = average(present.map(Number));
      const trainNumbers = trainValues.map(value => value === null ? mean : Number(value));
      const testNumbers = testValues.map(value => value === null ? mean : Number(value));
      appendFeature(column.name, trainNumbers, testNumbers, true);

      if (engineered && column.name === options.featureColumn) {
        const square = (value: number) => value ** 2;
        appendFeature(column.name + "²", trainNumbers.map(square), testNumbers.map(square), true);
      }
    } else {
      const counts = new Map<string, number>();
      for (const value of present.map(String)) counts.set(value, (counts.get(value) ?? 0) + 1);
      const levels = [...counts.keys()].sort();
      const mode = levels.reduce((best, value) =>
        counts.get(value)! > counts.get(best)! ? value : best);
      const trainLabels = trainValues.map(value => value === null ? mode : String(value));
      const testLabels = testValues.map(value => value === null ? mode : String(value));
      unknownLevels += testLabels.filter(value => !counts.has(value)).length;
      for (const level of levels) {
        const indicator = (value: string) => Number(value === level);
        appendFeature(column.name + " = " + level, trainLabels.map(indicator), testLabels.map(indicator), false);
        encodedFeatures++;
      }
    }
  }

  if (options.missing === "impute") {
    log.push("Filled " + imputedTrain + " training and " + imputedTest
      + " test predictor cells using fitted numeric means or categorical modes.");
  }
  if (engineered) {
    log.push("Added " + options.featureColumn + "² for " + rows.length + " rows after missing-value handling.");
  }
  if (options.scale) {
    log.push("Standardized " + (numericFeatures - constant.length) + " numeric features across "
      + rows.length + " rows using fitted means and standard deviations.");
    if (constant.length > 0) {
      log.push("Set " + constant.length + " features constant in training to zero: " + constant.join(", ") + ".");
    }
  }
  if (options.encode) {
    log.push("One-hot encoded " + categorical.length + " categorical predictors into " + encodedFeatures
      + " indicator columns across " + rows.length + " rows using fitted categories.");
    if (unknownLevels > 0) {
      log.push("Used all-zero indicators for " + unknownLevels + " test cells with categories unseen in training.");
    }
  }
  log.push("Prepared " + rows.length + " rows and " + featureNames.length + " features.");
  return {
    trainX,
    testX,
    trainY: targetIndex === -1 ? [] : train.map(row => row[targetIndex]),
    testY: targetIndex === -1 ? [] : test.map(row => row[targetIndex]),
    featureNames,
    log,
  };
}
