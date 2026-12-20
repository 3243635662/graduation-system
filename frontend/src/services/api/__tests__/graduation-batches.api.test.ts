import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  cancelStudentImport,
  confirmStudentImport,
  createGraduationBatch,
  downloadStudentImportTemplate,
  getStudentImportJob,
  listBatchStudents,
  listGraduationBatches,
  listStudentImportJobs,
  listStudentImportRows,
  parseContentDispositionFileName,
  previewStudentImport,
  transitionGraduationBatch,
} from '../graduation-batches.api'

const apiRequest = vi.hoisted(() => vi.fn())
const axiosGet = vi.hoisted(() => vi.fn())
const axiosPost = vi.hoisted(() => vi.fn())

vi.mock('@/lib/api-client', () => ({ apiRequest }))

vi.mock('axios', async (importOriginal) => {
  const actual = await importOriginal<typeof import('axios')>()

  return {
    ...actual,
    default: {
      ...actual.default,
      get: axiosGet,
      post: axiosPost,
    },
  }
})

describe('graduation-batches api', () => {
  beforeEach(() => {
    apiRequest.mockReset()
    apiRequest.mockResolvedValue({ total: 0, list: [] })
    axiosGet.mockReset()
    axiosPost.mockReset()
  })

  it('批次列表只传有值的筛选条件', async () => {
    await listGraduationBatches({ page: 1, pageSize: 10, keyword: '2026', status: undefined })

    expect(apiRequest).toHaveBeenCalledWith('/graduation-batches', {
      method: 'GET',
      query: { page: 1, pageSize: 10, keyword: '2026' },
    })
  })

  it('创建批次把学年转成数字并保留可空时间', async () => {
    await createGraduationBatch({
      code: '2026-SPRING',
      name: '2026 届',
      academicYear: 2026,
      startAt: null,
      endAt: null,
    })

    expect(apiRequest).toHaveBeenCalledWith('/graduation-batches', {
      method: 'POST',
      body: {
        code: '2026-SPRING',
        name: '2026 届',
        academicYear: 2026,
        startAt: null,
        endAt: null,
      },
    })
  })

  it('状态流转把目标状态放进请求体', async () => {
    await transitionGraduationBatch('batch-1', 'UPCOMING')

    expect(apiRequest).toHaveBeenCalledWith('/graduation-batches/batch-1/transition', {
      method: 'POST',
      body: { status: 'UPCOMING' },
    })
  })

  it('批次学生名单使用批次维度路径并丢弃空筛选', async () => {
    await listBatchStudents('batch-1', {
      page: 2,
      pageSize: 20,
      studentNo: '2021001',
      realName: '',
      departmentId: undefined,
    })

    expect(apiRequest).toHaveBeenCalledWith('/graduation-batches/batch-1/students', {
      method: 'GET',
      query: { page: 2, pageSize: 20, studentNo: '2021001' },
    })
  })

  it('导入历史与行记录分别走各自的路径', async () => {
    await listStudentImportJobs('batch-1', { page: 1, pageSize: 5 })
    await listStudentImportRows('job-1', { page: 1, pageSize: 10, status: 'INVALID' })

    expect(apiRequest).toHaveBeenNthCalledWith(1, '/graduation-batches/batch-1/student-imports', {
      method: 'GET',
      query: { page: 1, pageSize: 5 },
    })
    expect(apiRequest).toHaveBeenNthCalledWith(2, '/student-batch-imports/job-1/rows', {
      method: 'GET',
      query: { page: 1, pageSize: 10, status: 'INVALID' },
    })
  })

  it('确认与取消都是无请求体的 POST', async () => {
    await confirmStudentImport('job-1')
    await cancelStudentImport('job-1')
    await getStudentImportJob('job-1')

    expect(apiRequest).toHaveBeenNthCalledWith(1, '/student-batch-imports/job-1/confirm', {
      method: 'POST',
      timeout: 150_000,
    })
    expect(apiRequest).toHaveBeenNthCalledWith(2, '/student-batch-imports/job-1/cancel', {
      method: 'POST',
    })
    expect(apiRequest).toHaveBeenNthCalledWith(3, '/student-batch-imports/job-1', { method: 'GET' })
  })

  it('预览上传使用 multipart 且字段名固定为 file', async () => {
    axiosPost.mockImplementation(async (_url, data, config) => {
      expect(data).toBeInstanceOf(FormData)
      expect((data as FormData).get('file')).toBeInstanceOf(File)
      expect([...(data as FormData).keys()]).toEqual(['file'])
      config?.onUploadProgress?.({ loaded: 50, total: 100 })

      return { data: { code: 0, data: { job: { id: 'job-1' }, rows: [] }, message: 'ok' } }
    })

    const progress = vi.fn()
    const file = new File(['a,b'], 'roster.csv', { type: 'text/csv' })
    const result = await previewStudentImport('batch-1', file, { onProgress: progress })

    expect(progress).toHaveBeenCalledWith(50)
    expect(result.job.id).toBe('job-1')
  })

  it('模板下载使用 blob 响应并触发浏览器保存', async () => {
    vi.useFakeTimers()

    const createObjectURL = vi.fn(() => 'blob:mock')
    const revokeObjectURL = vi.fn()
    const anchorClick = vi.fn()

    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL })
    vi.spyOn(document, 'createElement').mockReturnValue({
      style: {},
      click: anchorClick,
      remove: vi.fn(),
    } as unknown as HTMLAnchorElement)
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => node)

    axiosGet.mockResolvedValue({
      data: new Blob(['xlsx']),
      headers: { 'content-disposition': "attachment; filename*=UTF-8''%E6%A8%A1%E6%9D%BF.xlsx" },
    })

    await downloadStudentImportTemplate('batch-1', 'xlsx')

    expect(axiosGet).toHaveBeenCalledWith(
      '/graduation-batches/batch-1/student-imports/template',
      expect.objectContaining({ responseType: 'blob', params: { format: 'xlsx' } }),
    )
    expect(createObjectURL).toHaveBeenCalled()
    expect(anchorClick).toHaveBeenCalled()

    vi.runAllTimers()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock')

    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
})

describe('parseContentDispositionFileName', () => {
  it('优先解析 RFC 5987 的 filename*', () => {
    const header = `attachment; filename="roster-template.xlsx"; filename*=UTF-8''${encodeURIComponent('学生名单导入模板.xlsx')}`

    expect(parseContentDispositionFileName(header)).toBe('学生名单导入模板.xlsx')
  })

  it('回退到普通 filename', () => {
    expect(parseContentDispositionFileName('attachment; filename="import-error-report.csv"')).toBe(
      'import-error-report.csv',
    )
  })

  it('缺失或非法时返回 null', () => {
    expect(parseContentDispositionFileName(undefined)).toBeNull()
    expect(parseContentDispositionFileName('')).toBeNull()
  })
})
