const graphemes = typeof globalThis.Intl?.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  : null;

/** 保留 UTF-16 码元上限，退到第一个超限字素的起点。 */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  if (graphemes) return text.slice(0, graphemes.segment(text).containing(max)!.index);
  // shortcut: 缺少 Segmenter 时只能保全码点，若要支持旧运行时的组合表情需补字素分段。
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

export function checkedText(raw: unknown, field: string, max: number): string {
  const text = String(raw ?? '').trim();
  if (text.length > max) throw new Error(`${field}最多 ${max} 个 UTF-16 码元，请缩短后再提交。`);
  if (/[\uD800-\uDFFF\uFFFD]/u.test(text)) throw new Error(`${field}含损坏字符，请修正后再提交。`);
  return text;
}
