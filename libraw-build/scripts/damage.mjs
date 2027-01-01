/** A copy of a file, damaged the same way for the same seed: `truncated`, or bytes overwritten in its `header` or `body`. */
export function damaged(source, kind, seed) {
  let state = seed * 2654435761 + 1;
  const random = () => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return (state >>> 0) / 2 ** 32;
  };
  if (kind === "truncated") return source.slice(0, Math.floor(source.length * (0.05 + 0.9 * random())));
  const result = source.slice();
  const [span, count] = kind === "header" ? [Math.min(65536, source.length), 40] : [source.length, 400];
  for (let i = 0; i < count; i++) result[Math.floor(random() * span)] = Math.floor(random() * 256);
  return result;
}
