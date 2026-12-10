import { describe, expect, it } from 'vitest'

import { getFallbackAvatarCdnUrl } from '../avatar-cdn'

describe('getFallbackAvatarCdnUrl', () => {
  it('ESA 地址失败时切换为同路径 EdgeOne 地址', () => {
    expect(getFallbackAvatarCdnUrl('https://esaimg.cdn1.vip/i/avatar.webp?v=1')).toBe(
      'https://edgeoneimg.cdn1.vip/i/avatar.webp?v=1',
    )
  })

  it('EdgeOne 地址失败时反向切换为同路径 ESA 地址', () => {
    expect(getFallbackAvatarCdnUrl('https://edgeoneimg.cdn1.vip/i/avatar.webp')).toBe(
      'https://esaimg.cdn1.vip/i/avatar.webp',
    )
  })

  it('非白名单域名或 blob/data 本地预览地址不触发切换', () => {
    expect(getFallbackAvatarCdnUrl('https://cdn.example.com/i/avatar.webp')).toBeNull()
    expect(getFallbackAvatarCdnUrl('blob:http://localhost:5173/1234')).toBeNull()
    expect(getFallbackAvatarCdnUrl('data:image/png;base64,abc')).toBeNull()
    expect(getFallbackAvatarCdnUrl('')).toBeNull()
  })
})
