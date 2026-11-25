export const AVATAR_MAX_FILE_SIZE = 2 * 1024 * 1024 // 2MB
export const AVATAR_STREAM_HIGH_WATER_MARK = 16 * 1024 // 16KB
export const AVATAR_DEFAULT_TIMEOUT_MS = 20_000

export const AVATAR_UPSTREAM_URL_DEFAULT = 'https://img.scdn.io/api/v1.php'
export const AVATAR_DEFAULT_CDN_DOMAIN = 'esaimg.cdn1.vip'

export const AVATAR_CDN_HOSTS = ['esaimg.cdn1.vip', 'edgeoneimg.cdn1.vip'] as const
export type AvatarCdnHost = (typeof AVATAR_CDN_HOSTS)[number]

export const AVATAR_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type AvatarMimeType = (typeof AVATAR_ALLOWED_MIME_TYPES)[number]

/** 全局进程级上游图床并发与速率保护（匹配 img.scdn.io 出口 IP 限流） */
export const AVATAR_UPSTREAM_CONCURRENCY_LIMIT = 5
export const AVATAR_UPSTREAM_SHORT_WINDOW_MS = 5_000
export const AVATAR_UPSTREAM_SHORT_WINDOW_LIMIT = 5
export const AVATAR_UPSTREAM_LONG_WINDOW_MS = 60_000
export const AVATAR_UPSTREAM_LONG_WINDOW_LIMIT = 120
