/** 行为验证码 hv.js 的类型声明。把本文件放进项目（例如 src/types/hv.d.ts）即可获得提示。 */

export type HvKind =
  | 'slider'
  | 'rotate'
  | 'degree'
  | 'restore'
  | 'word'
  | 'order'
  | 'icon'
  | 'jigsaw'
  | 'gesture'
  | 'silent'

export interface HvSuccessInfo {
  /** 这次验证的形态；silent 表示低风险访客免答题通过 */
  kind: HvKind
  /** 票据剩余有效秒数 */
  expiresIn: number
  /** 控制台「预览形态」内部用：传了 preview 的验证通过时为 true（票据核验一律失败）；接入的页面不会出现 */
  preview?: true
}

export interface HvError {
  /**
   * 数字：平台返回的业务码（如 69307 额度用完、69306 域名不在白名单）。
   * 字符串：浏览器端的情况 —— network / timeout / http_<状态码> / bad_response / image /
   * unsupported（多半是页面不是 HTTPS）/ busy / pow / crypto / bad_challenge / config。
   */
  code: number | string
  message: string
  /** 平台给出的原因码（data.reason），没有时不带 */
  reason?: string
}

export interface HvOptions {
  /** 应用编号（hv 开头的 18 位） */
  appId: string
  /** popup：弹出（默认；窄屏从底部弹出）；embed：嵌进 el */
  mode?: 'popup' | 'embed'
  /** embed 必填。popup 可选：给了就在里面画一条「点击进行安全验证」触发条 */
  el?: string | HTMLElement
  /** 不传时使用应用里设置的外观 */
  theme?: 'auto' | 'light' | 'dark'
  /** 不传时使用应用里设置的提示语言；应用设的是「跟随页面语言」时按页面语言 */
  lang?: 'zh-CN' | 'en'
  /** 您自己的帮助页（http 或 https 地址）：给了，「遇到问题」面板里多一个「更多帮助」链接；不传时使用应用里设置的帮助链接 */
  helpUrl?: string
  onSuccess?: (ticket: string, info: HvSuccessInfo) => void
  onError?: (err: HvError) => void
  /** 访客自己关掉了验证框 */
  onClose?: () => void
  /**
   * 出题签名：应用在控制台开了「强制签名」才需要。由您的服务端用应用密钥签发（server/ 里各语言的 startSign），
   * 也可以给一个函数，每次出题调用一次（返回签名或 Promise），页面久挂时用它现取新的
   */
  sign?: string | (() => string | Promise<string>)
  /** 控制台「预览形态」内部用的预览令牌（控制台不对外展示）；接入时不要传 */
  preview?: string
}

export interface HvInstance {
  /** 弹出验证框 / 开始验证 */
  show(): void
  /** 作废当前票据并回到初始状态（业务失败后让访客重新验证） */
  reset(): void
  /** 移除验证框并解除所有事件（单页应用离开页面时调用） */
  destroy(): void
}

export interface HumanVerifyStatic {
  version: string
  /** 缺少 appId、embed 缺少 el、浏览器不支持 Shadow DOM 时直接抛错 */
  create(options: HvOptions): HvInstance
}

declare global {
  interface Window {
    HumanVerify: HumanVerifyStatic
  }
  const HumanVerify: HumanVerifyStatic
}
