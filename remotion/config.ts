export const REEL_FPS = 24;
export const REEL_SCENE_COUNT = 4;
export const REEL_SCENE_DURATION_IN_FRAMES = 66;
export const REEL_TRANSITION_DURATION_IN_FRAMES = 10;
export const REEL_DURATION_IN_FRAMES =
  REEL_SCENE_COUNT * REEL_SCENE_DURATION_IN_FRAMES -
  (REEL_SCENE_COUNT - 1) * REEL_TRANSITION_DURATION_IN_FRAMES;

/** Scenes stretch to fit their narration, within these bounds. */
export const REEL_MIN_SCENE_FRAMES = 54;
export const REEL_MAX_SCENE_FRAMES = 192;

/** Total reel length in frames for per-scene durations (defaults to the fixed layout). */
export function reelDuration(sceneDurations?: number[]): number {
  if (!sceneDurations || sceneDurations.length === 0) {
    return REEL_DURATION_IN_FRAMES;
  }
  return (
    sceneDurations.reduce((sum, frames) => sum + frames, 0) -
    Math.max(0, sceneDurations.length - 1) * REEL_TRANSITION_DURATION_IN_FRAMES
  );
}

/** Frame at which each scene becomes visible (transitions overlap scenes). */
export function sceneStartFrames(sceneDurations: number[]): number[] {
  const starts: number[] = [];
  let cursor = 0;
  sceneDurations.forEach((frames) => {
    starts.push(cursor);
    cursor += frames - REEL_TRANSITION_DURATION_IN_FRAMES;
  });
  return starts;
}
