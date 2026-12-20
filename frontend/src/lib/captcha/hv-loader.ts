import type { HumanVerifyStatic } from '@/types/hv'

/**
 * 按需加载行为验证码脚本 hv.js。
 *
 * 脚本必须始终从接口域名在线加载，不能下载到自己的服务器或打包进产物：
 * hv.js 靠自己的地址推导出题与提交答案接口，并会随防护策略更新。
 * 同一个页面只会加载一次；加载失败后可以再次调用重试。
 */
let pending: Promise<HumanVerifyStatic> | null = null

export function loadHumanVerify(apiBase: string): Promise<HumanVerifyStatic> {
  if (typeof window === 'undefined') return Promise.reject(new Error('只能在浏览器里加载'))

  if (window.HumanVerify) return Promise.resolve(window.HumanVerify)

  if (pending) return pending

  if (!/^https?:\/\//i.test(apiBase)) {
    return Promise.reject(new Error('行为验证码接口地址配置错误'))
  }

  pending = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    // 地址必须以 /hv/v1/hv.js 结尾：脚本靠自己的地址找到出题接口
    script.src = `${String(apiBase).replace(/\/+$/, '')}/hv/v1/hv.js`
    script.async = true
    script.addEventListener('load', () => {
      if (window.HumanVerify) {
        resolve(window.HumanVerify)
      } else {
        pending = null
        reject(new Error('hv.js 已加载，但没有找到 HumanVerify'))
      }
    })
    script.addEventListener('error', () => {
      pending = null
      script.remove()
      reject(new Error('hv.js 加载失败，请检查接口域名与网络'))
    })
    document.head.appendChild(script)
  })

  return pending
}
