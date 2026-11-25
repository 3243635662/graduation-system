export const AVATAR_CDN_HOSTS = ['esaimg.cdn1.vip', 'edgeoneimg.cdn1.vip'] as const

export type AvatarCdnHost = (typeof AVATAR_CDN_HOSTS)[number]

/**
 * 构造双 CDN 故障切换的备用头像 URL。
 *
 * - ESA (`esaimg.cdn1.vip`) 失败 -> 切换为 EdgeOne (`edgeoneimg.cdn1.vip`)
 * - EdgeOne (`edgeoneimg.cdn1.vip`) 失败 -> 反向切换为 ESA (`esaimg.cdn1.vip`)
 * - 非双 CDN 域名或 blob:/data: 本地预览地址返回 null，不进行切换
 */
export function getFallbackAvatarCdnUrl(currentUrl: string): string | null {
  const trimmed = currentUrl.trim()
  if (!trimmed) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null
  }

  if (parsed.hostname === 'esaimg.cdn1.vip') {
    parsed.hostname = 'edgeoneimg.cdn1.vip'
    return parsed.toString()
  }

  if (parsed.hostname === 'edgeoneimg.cdn1.vip') {
    parsed.hostname = 'esaimg.cdn1.vip'
    return parsed.toString()
  }

  return null
}
