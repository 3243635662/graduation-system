import { apiFetch } from '@/lib/api-client'
import { ApiError } from '@/lib/api-response'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { uploadFile } from '../files.api'

vi.mock('@/lib/api-client', () => ({
  apiFetch: vi.fn(),
  apiRequest: vi.fn(),
}))

const uploaded = {
  id: 'file-1',
  originalName: 'notes.txt',
  mimeType: 'text/plain',
  extension: 'txt',
  sizeBytes: '5',
  sha256: null,
  purpose: 'GENERAL_ATTACHMENT',
  status: 'AVAILABLE',
  provider: 'LOCAL',
  uploadedAt: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
}

describe('uploadFile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('以 FormData 上传且用途固定为 GENERAL_ATTACHMENT', async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      code: 0,
      message: '请求成功',
      data: uploaded,
    } as never)

    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' })
    const result = await uploadFile(file)

    expect(result).toEqual(uploaded)
    expect(apiFetch).toHaveBeenCalledWith('/files?purpose=GENERAL_ATTACHMENT', {
      method: 'POST',
      body: expect.any(FormData),
    })

    const options = vi.mocked(apiFetch).mock.calls[0]?.[1] as { body: FormData }

    expect(options.body.get('file')).toBe(file)
  })

  it('后端业务错误转换为 ApiError', async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      code: 41500,
      message: '文件类型不在允许范围内',
      data: null,
    } as never)

    const file = new File(['x'], 'x.exe', { type: 'application/octet-stream' })

    await expect(uploadFile(file)).rejects.toBeInstanceOf(ApiError)
  })
})
