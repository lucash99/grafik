/* Liczy grafik poza głównym wątkiem, żeby strona nie zamarzała. */
importScripts('engine.js');

self.onmessage = function (event) {
  const { problem, options } = event.data;
  const result = self.GrafikEngine.solve(problem, {
    ...options,
    onProgress: (progress) => self.postMessage({ type: 'progress', progress }),
  });
  self.postMessage({ type: 'done', result });
};
