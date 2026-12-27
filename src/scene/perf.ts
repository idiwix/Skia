export interface ScenePerf {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
}

/** Mutable telemetry object updated by useFrame and polled by HUD on an interval. */
export const scenePerf: ScenePerf = {
  fps: 60,
  frameMs: 16.6,
  drawCalls: 0,
  triangles: 0,
};
