export function altitudeProfile(segments = []) {
  const runs = [];
  const samples = [];
  for (const segment of segments) {
    let run = [];
    for (const point of segment) {
      if (!Number.isFinite(point.altitude) || !Number.isFinite(point.time)) {
        run = [];
        continue;
      }
      if (!run.length || point.time < run.at(-1).time) {
        run = [];
        runs.push(run);
      }
      run.push(point);
      samples.push(point);
    }
  }
  if (!samples.length) return null;
  let minTime = Infinity, maxTime = -Infinity, minAltitude = Infinity, maxAltitude = -Infinity;
  for (const point of samples) {
    minTime = Math.min(minTime, point.time); maxTime = Math.max(maxTime, point.time);
    minAltitude = Math.min(minAltitude, point.altitude); maxAltitude = Math.max(maxAltitude, point.altitude);
  }
  const padding = Math.max(1, (maxAltitude - minAltitude) * .1);
  const low = minAltitude - padding, high = maxAltitude + padding;
  const start = minTime === maxTime ? minTime - 500 : minTime;
  const end = minTime === maxTime ? maxTime + 500 : maxTime;
  const x = time => 62 + (time - start) / (end - start) * 554;
  const y = altitude => 150 - (altitude - low) / (high - low) * 126;
  return {
    minAltitude, maxAltitude, minTime, maxTime,
    runs: runs.map(run => run.map(point => ({ x: x(point.time), y: y(point.altitude) }))),
    altitudeTicks: [low, (low + high) / 2, high].map(value => ({ y: y(value), label: value.toFixed(1) })),
    timeTicks: (minTime === maxTime ? [minTime] : [minTime, (minTime + maxTime) / 2, maxTime]).map(time => ({ x: x(time), label: new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) })),
  };
}
