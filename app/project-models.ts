export type RegressionResult = {
  mae: number;
  r2: number | null;
  actual: number[];
  predicted: number[];
};

export type ClassificationResult = {
  accuracy: number;
  labels: string[];
  matrix: number[][];
};

export type ClusteringResult = {
  assignments: number[];
  sizes: number[];
  inertia: number;
  centroids: number[][];
};

type FeatureScale = {
  magnitude: number;
  mean: number;
  deviation: number;
};

function validateRows(rows: number[][], expectedWidth?: number): number {
  const width = expectedWidth ?? rows[0]?.length ?? 0;
  if (rows.length === 0 || width === 0) {
    throw new Error("The model needs at least one row and one numeric feature.");
  }
  if (rows.some((row) => row.length !== width || row.some((value) => !Number.isFinite(value)))) {
    throw new Error("Every model row must have the same number of finite numeric features.");
  }
  return width;
}

function maxMagnitude(values: number[]): number {
  let magnitude = 0;
  for (const value of values) {
    magnitude = Math.max(magnitude, Math.abs(value));
  }
  return magnitude;
}

function requireFinite(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("The model calculation exceeded the supported numeric range.");
  }
  return value;
}

function fitFeatureScale(rows: number[][], width: number): FeatureScale[] {
  return Array.from({ length: width }, (_, column) => {
    const values = rows.map((row) => row[column]);
    const magnitude = maxMagnitude(values) || 1;
    const scaled = values.map((value) => value / magnitude);
    const mean = scaled.reduce((total, value) => total + value, 0) / rows.length;
    const deviation = Math.sqrt(
      scaled.reduce((total, value) => total + (value - mean) ** 2, 0) / rows.length,
    );
    return { magnitude, mean, deviation };
  });
}

function normalizeFeatures(rows: number[][], scales: FeatureScale[]): number[][] {
  return rows.map((row) =>
    scales.map(({ magnitude, mean, deviation }, column) =>
      deviation === 0 ? 0 : requireFinite((row[column] / magnitude - mean) / deviation),
    ),
  );
}

function regressionMetrics(actual: number[], predicted: number[]): RegressionResult {
  const magnitude = Math.max(maxMagnitude(actual), maxMagnitude(predicted)) || 1;
  const scaledActual = actual.map((value) => value / magnitude);
  const mean = scaledActual.reduce((total, value) => total + value, 0) / actual.length;
  let absoluteError = 0;
  let squaredError = 0;
  let totalVariation = 0;

  for (let index = 0; index < actual.length; index += 1) {
    const residual = scaledActual[index] - predicted[index] / magnitude;
    absoluteError += Math.abs(residual);
    squaredError += residual ** 2;
    totalVariation += (scaledActual[index] - mean) ** 2;
  }

  return {
    mae: requireFinite((absoluteError / actual.length) * magnitude),
    r2: actual.every((value) => value === actual[0])
      ? null
      : requireFinite(1 - squaredError / totalVariation),
    actual: actual.slice(),
    predicted,
  };
}

export function runRegression(
  trainX: number[][],
  trainY: number[],
  testX: number[][],
  testY: number[],
): RegressionResult {
  const width = validateRows(trainX);
  validateRows(testX, width);
  if (
    trainY.length !== trainX.length ||
    testY.length !== testX.length ||
    trainY.some((value) => !Number.isFinite(value)) ||
    testY.some((value) => !Number.isFinite(value))
  ) {
    throw new Error("Regression needs a finite numeric target for each row.");
  }

  // Fit in normalized coordinates so the ridge penalty is independent of feature units.
  const scales = fitFeatureScale(trainX, width);
  const features = normalizeFeatures(trainX, scales);
  const targetMagnitude = maxMagnitude(trainY) || 1;
  const targets = trainY.map((value) => value / targetMagnitude);
  const targetMean = targets.reduce((total, value) => total + value, 0) / targets.length;
  const gram = Array.from({ length: width }, () => Array<number>(width).fill(0));
  const response = Array<number>(width).fill(0);

  for (let sample = 0; sample < features.length; sample += 1) {
    const row = features[sample];
    const target = targets[sample] - targetMean;
    for (let column = 0; column < width; column += 1) {
      response[column] += row[column] * target;
      for (let other = 0; other <= column; other += 1) {
        gram[column][other] += row[column] * row[other];
      }
    }
  }

  // The regularized Gram matrix is positive definite, so Cholesky needs no pivoting.
  const penalty = 1e-6 * trainX.length;
  const lower = Array.from({ length: width }, () => Array<number>(width).fill(0));
  for (let row = 0; row < width; row += 1) {
    for (let column = 0; column <= row; column += 1) {
      let value = gram[row][column];
      for (let previous = 0; previous < column; previous += 1) {
        value -= lower[row][previous] * lower[column][previous];
      }
      lower[row][column] = row === column
        ? Math.sqrt(value + penalty)
        : value / lower[column][column];
    }
  }

  const intermediate = Array<number>(width).fill(0);
  for (let row = 0; row < width; row += 1) {
    let value = response[row];
    for (let column = 0; column < row; column += 1) {
      value -= lower[row][column] * intermediate[column];
    }
    intermediate[row] = value / lower[row][row];
  }

  const coefficients = Array<number>(width).fill(0);
  for (let row = width - 1; row >= 0; row -= 1) {
    let value = intermediate[row];
    for (let column = row + 1; column < width; column += 1) {
      value -= lower[column][row] * coefficients[column];
    }
    coefficients[row] = value / lower[row][row];
  }

  const predicted = normalizeFeatures(testX, scales).map((row) => {
    const estimate = row.reduce((total, value, column) => total + value * coefficients[column], targetMean);
    return requireFinite(estimate * targetMagnitude);
  });

  return regressionMetrics(testY, predicted);
}

function squaredDistance(first: number[], second: number[]): number {
  let distance = 0;
  for (let column = 0; column < first.length; column += 1) {
    distance += (first[column] - second[column]) ** 2;
  }
  return requireFinite(distance);
}

export function runClassification(
  trainX: number[][],
  trainY: string[],
  testX: number[][],
  testY: string[],
): ClassificationResult {
  const width = validateRows(trainX);
  validateRows(testX, width);
  if (
    trainY.length !== trainX.length ||
    testY.length !== testX.length ||
    trainY.some((value) => typeof value !== "string") ||
    testY.some((value) => typeof value !== "string")
  ) {
    throw new Error("Classification needs a class label for each row.");
  }

  const labels = [...new Set([...trainY, ...testY])].sort();
  const labelIndex = new Map(labels.map((label, index) => [label, index]));
  const trainLabels = trainY.map((label) => labelIndex.get(label)!);
  const matrix = labels.map(() => Array<number>(labels.length).fill(0));
  const neighborCount = Math.min(5, trainX.length);
  let correct = 0;

  for (let sample = 0; sample < testX.length; sample += 1) {
    const neighbors = trainX
      .map((row, index) => ({ index, distance: squaredDistance(row, testX[sample]) }))
      .sort((first, second) => first.distance - second.distance || first.index - second.index)
      .slice(0, neighborCount);

    const votes = labels.map(() => ({ count: 0, distance: 0 }));
    for (const neighbor of neighbors) {
      const vote = votes[trainLabels[neighbor.index]];
      vote.count += 1;
      vote.distance += neighbor.distance / neighborCount;
    }

    let predicted = 0;
    for (let candidate = 1; candidate < labels.length; candidate += 1) {
      if (
        votes[candidate].count > votes[predicted].count ||
        (votes[candidate].count === votes[predicted].count &&
          votes[candidate].distance < votes[predicted].distance)
      ) {
        predicted = candidate;
      }
    }
    const actual = labelIndex.get(testY[sample])!;
    matrix[actual][predicted] += 1;
    if (actual === predicted) correct += 1;
  }

  return { accuracy: correct / testX.length, labels, matrix };
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function initialCentroids(rows: number[][], clusters: number, random: () => number): number[][] {
  const selected = new Set<number>();
  const centroids: number[][] = [];
  const distances = Array<number>(rows.length).fill(Infinity);
  let next = Math.floor(random() * rows.length);

  for (let cluster = 0; cluster < clusters; cluster += 1) {
    selected.add(next);
    const centroid = rows[next];
    centroids.push(centroid);
    if (cluster === clusters - 1) break;

    let maxDistance = 0;
    for (let sample = 0; sample < rows.length; sample += 1) {
      distances[sample] = Math.min(distances[sample], squaredDistance(rows[sample], centroid));
      maxDistance = Math.max(maxDistance, distances[sample]);
    }

    if (maxDistance === 0) {
      next = rows.findIndex((_, index) => !selected.has(index));
      continue;
    }

    const weights = distances.map((distance) => distance / maxDistance);
    let threshold = random() * weights.reduce((total, weight) => total + weight, 0);
    for (let sample = 0; sample < weights.length; sample += 1) {
      if (weights[sample] === 0) continue;
      next = sample;
      threshold -= weights[sample];
      if (threshold < 0) break;
    }
  }

  return centroids;
}

export function runClustering(rows: number[][], clusters: number, seed: number): ClusteringResult {
  const width = validateRows(rows);
  if (!Number.isInteger(clusters) || clusters < 1 || clusters > rows.length) {
    throw new Error("Choose at least one cluster and no more clusters than rows.");
  }
  if (!Number.isSafeInteger(seed)) {
    throw new Error("The clustering seed must be a safe integer.");
  }

  let centroids = initialCentroids(rows, clusters, seededRandom(seed));
  const assignments = Array<number>(rows.length).fill(-1);
  const sizes = Array<number>(clusters).fill(0);
  const distances = Array<number>(rows.length).fill(0);

  for (let iteration = 0; iteration < 100; iteration += 1) {
    let changed = false;
    sizes.fill(0);
    for (let sample = 0; sample < rows.length; sample += 1) {
      const previous = assignments[sample];
      // Keep an existing assignment on exact ties, including duplicate rows.
      let nearest = Math.max(previous, 0);
      let distance = squaredDistance(rows[sample], centroids[nearest]);
      for (let cluster = 0; cluster < clusters; cluster += 1) {
        const candidate = squaredDistance(rows[sample], centroids[cluster]);
        if (candidate < distance) {
          nearest = cluster;
          distance = candidate;
        }
      }
      assignments[sample] = nearest;
      distances[sample] = distance;
      sizes[nearest] += 1;
      changed ||= nearest !== previous;
    }

    for (let cluster = 0; cluster < clusters; cluster += 1) {
      if (sizes[cluster] !== 0) continue;
      let farthest = -1;
      for (let sample = 0; sample < rows.length; sample += 1) {
        if (sizes[assignments[sample]] > 1 &&
            (farthest === -1 || distances[sample] > distances[farthest])) {
          farthest = sample;
        }
      }
      sizes[assignments[farthest]] -= 1;
      assignments[farthest] = cluster;
      sizes[cluster] += 1;
      changed = true;
    }

    if (!changed) break;
    centroids = Array.from({ length: clusters }, () => Array<number>(width).fill(0));
    const counts = Array<number>(clusters).fill(0);
    for (let sample = 0; sample < rows.length; sample += 1) {
      const cluster = assignments[sample];
      counts[cluster] += 1;
      for (let column = 0; column < width; column += 1) {
        const mean = centroids[cluster][column];
        centroids[cluster][column] = mean + (rows[sample][column] - mean) / counts[cluster];
      }
    }
  }

  const inertia = rows.reduce(
    (total, row, index) => total + squaredDistance(row, centroids[assignments[index]]),
    0,
  );
  return { assignments, sizes, inertia: requireFinite(inertia), centroids };
}
