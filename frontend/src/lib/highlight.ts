/** 关键词高亮的文本片段 */
export interface HighlightSegment {
  text: string
  hit: boolean
}

/** 把文本按关键词切成命中/未命中片段，大小写不敏感，支持多次命中 */
export function splitHighlight(text: string, keyword: string): HighlightSegment[] {
  const target = keyword.trim()

  if (!target) return [{ text, hit: false }]

  const lowerText = text.toLowerCase()
  const lowerTarget = target.toLowerCase()
  const segments: HighlightSegment[] = []
  let cursor = 0
  let index = lowerText.indexOf(lowerTarget)

  while (index !== -1) {
    if (index > cursor) {
      segments.push({ text: text.slice(cursor, index), hit: false })
    }

    segments.push({ text: text.slice(index, index + target.length), hit: true })
    cursor = index + target.length
    index = lowerText.indexOf(lowerTarget, cursor)
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), hit: false })
  }

  return segments.length > 0 ? segments : [{ text, hit: false }]
}
