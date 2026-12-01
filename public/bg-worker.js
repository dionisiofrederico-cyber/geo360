/* Geo360 Background Web Worker — Prevents browser tab throttling when minimized */
let timer = null;

self.onmessage = (e) => {
  const { cmd, intervalMs } = e.data || {};
  if (cmd === 'start') {
    if (timer) clearInterval(timer);
    const ms = Math.max(2500, Number(intervalMs) || 4000);
    timer = setInterval(() => {
      self.postMessage({ type: 'bg_tick', ts: Date.now() });
    }, ms);
  } else if (cmd === 'stop') {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }
};
