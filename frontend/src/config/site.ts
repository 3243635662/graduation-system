/**
 * 站点品牌资源。
 *
 * - light / dark：主题化主标志（透明底），分别用于浅色与深色界面
 * - icon：带深色底板的完整产品图标，用于 App / PWA / 桌面快捷方式
 * - symbol：透明底符号，用于品牌宣传与大尺寸场景
 */
export const SITE_CONFIG = {
  logo: {
    light: '/logo-dark.svg',
    dark: '/logo.svg',
    icon: '/brand/product-icon.svg',
    symbol: '/brand/product-symbol.svg',
  },
} as const
