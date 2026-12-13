// A worker keeps the beat, because timers on the page itself slow down while its window is hidden.
export function startTicker(onTick, every = 40) {
  const worker = new Worker(new URL('./ticker-worker.js', import.meta.url), { name: String(every) });
  worker.onmessage = onTick;
  return () => worker.terminate();
}
