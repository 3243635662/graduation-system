import { setAccessToken } from '@/lib/access-token'
import { ApiError } from '@/lib/api-response'
import axios from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { uploadMyAvatar } from '../users.api'

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<typeof import('axios')>()
  return {
    ...actual,
    default: {
      ...actual.default,
      patch: vi.fn(),
    },
  }
})

describe('uploadMyAvatar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setAccessToken('token-123')
  })

  it('使用 Axios 和 FormData 上传头像并报告进度', async () => {
    const mockUser = {
      id: 'u1',
      email: 'u1@example.test',
      phone: null,
      realName: '张三',
      avatarUrl: 'https://esaimg.cdn1.vip/i/new.webp',
      status: 'ACTIVE' as const,
      roles: [],
      permissions: [],
    }

    vi.mocked(axios.patch).mockImplementation(async (_url, data, config) => {
      expect(data).toBeInstanceOf(FormData)
      expect((data as FormData).get('image')).toBeInstanceOf(File)
      expect(config?.headers?.Authorization).toBe('Bearer token-123')
      config?.onUploadProgress?.({ loaded: 50, total: 100 } as never)

      return {
        data: { code: 0, data: mockUser, message: '请求成功' },
      } as never
    })

    const progress = vi.fn()
    const file = new File(['png'], 'avatar.png', { type: 'image/png' })
    const result = await uploadMyAvatar(file, { onProgress: progress })

    expect(progress).toHaveBeenCalledWith(50)
    expect(result.avatarUrl).toBe('https://esaimg.cdn1.vip/i/new.webp')
  })

  it('后端返回业务错误时转换为 ApiError', async () => {
    vi.mocked(axios.patch).mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 415,
        data: { code: 41500, data: null, message: '仅支持 JPEG、PNG 或 WebP 格式的图片文件' },
      },
    })

    const file = new File(['svg'], 'fake.png', { type: 'image/png' })
    await expect(uploadMyAvatar(file)).rejects.toBeInstanceOf(ApiError)
  })
})
