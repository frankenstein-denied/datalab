import { executeAnalysis } from "./analysis-engine";
import type { AnalysisRequest, AnalysisResponse } from "./analysis-engine";

self.onmessage = (event: MessageEvent<AnalysisRequest>) => {
  let response: AnalysisResponse;
  try {
    response = { run: executeAnalysis(event.data) };
  } catch (error) {
    response = { error: error instanceof Error ? error.message : "Analysis could not finish." };
  }
  self.postMessage(response);
};
