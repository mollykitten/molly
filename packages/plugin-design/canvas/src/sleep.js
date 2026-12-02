/** Blocks the thread for a few milliseconds (waiting on another process). */
export const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
