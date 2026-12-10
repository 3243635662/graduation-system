import { describe, expect, it, vi } from 'vitest'

const toastError = vi.fn()
const toastSuccess = vi.fn()

vi.mock('vue-sonner', () => ({
  toast: {
    error: toastError,
    success: toastSuccess,
  },
}))

const { useSubmitAction } = await import('../use-submit-action')

describe('useSubmitAction', () => {
  it('成功后触发 success 提示与 onSuccess', async () => {
    const { submitting, submit } = useSubmitAction()
    const onSuccess = vi.fn()

    const ok = await submit(async () => undefined, { success: '已保存', onSuccess })

    expect(ok).toBe(true)
    expect(toastSuccess).toHaveBeenCalledWith('已保存')
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(submitting.value).toBe(false)
  })

  it('失败时弹出错误并调用 onError，便于对话框展示具体原因', async () => {
    const { submit } = useSubmitAction()
    const onError = vi.fn()

    const ok = await submit(
      async () => {
        throw new Error('存在 2 个启用状态的下级组织')
      },
      { onError },
    )

    expect(ok).toBe(false)
    expect(toastError).toHaveBeenCalledWith('存在 2 个启用状态的下级组织')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: '存在 2 个启用状态的下级组织' }),
    )
  })

  it('提交进行中时拒绝重复提交', async () => {
    const { submit } = useSubmitAction()
    let release: (() => void) | undefined
    const task = () =>
      new Promise<void>((resolve) => {
        release = resolve
      })

    const first = submit(task)
    const second = submit(task)

    expect(await second).toBe(false)

    release?.()
    expect(await first).toBe(true)
  })
})
