<script setup lang="ts">
/**
 * 壹云数据行为验证码封装组件。
 *
 * 默认读取前端 .env 的 APP_ID / APP_API_BASE，用法：
 *   <CaptchaVerify ref="captchaRef" @success="onVerified" @error="onCaptchaError" />
 *   captchaRef.value?.show()
 *
 * 票据两分钟有效且只能核验一次：业务请求失败后必须调用 reset() 让访客重新验证。
 */
import { CAPTCHA_API_BASE, CAPTCHA_APP_ID } from '@/constants/captcha'
import { loadHumanVerify } from '@/lib/captcha/hv-loader'
import type { HvError, HvInstance, HvOptions, HvSuccessInfo, HumanVerifyStatic } from '@/types/hv'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

const props = withDefaults(
  defineProps<{
    /** 应用编号，默认读取 VITE/APP_ID */
    appId?: string
    /** 接口域名，默认读取 APP_API_BASE */
    apiBase?: string
    mode?: 'popup' | 'embed'
    /** popup 模式下是否在组件位置画触发条；默认 false，只由 show() 弹出 */
    trigger?: boolean
    theme?: 'auto' | 'light' | 'dark'
    lang?: 'zh-CN' | 'en'
  }>(),
  {
    mode: 'popup',
    trigger: false,
  },
)

const emit = defineEmits<{
  success: [ticket: string, info: HvSuccessInfo]
  error: [err: HvError]
  close: []
}>()

const { locale } = useI18n()
const box = ref<HTMLElement | null>(null)

const effectiveAppId = computed(() => props.appId || CAPTCHA_APP_ID)
const effectiveApiBase = computed(() => props.apiBase || CAPTCHA_API_BASE)
const effectiveLang = computed<'zh-CN' | 'en'>(
  () => props.lang ?? (locale.value.toLowerCase().startsWith('en') ? 'en' : 'zh-CN'),
)

let instance: HvInstance | null = null
let alive = true
let wantShow = false
let mountSeq = 0

async function mount(): Promise<void> {
  const seq = ++mountSeq
  instance?.destroy()
  instance = null

  const appId = effectiveAppId.value
  const apiBase = effectiveApiBase.value

  if (!appId) {
    emit('error', { code: 'config', message: '未配置行为验证码应用编号' })
    return
  }

  let HumanVerifySdk: HumanVerifyStatic

  try {
    HumanVerifySdk = await loadHumanVerify(apiBase)
  } catch (error) {
    if (seq !== mountSeq || !alive) return
    emit('error', {
      code: 'network',
      message: error instanceof Error ? error.message : 'hv.js 加载失败',
    })
    return
  }

  if (seq !== mountSeq || !alive) return

  const options: HvOptions = {
    appId,
    mode: props.mode,
    theme: props.theme,
    lang: effectiveLang.value,
    onSuccess: (ticket, info) => emit('success', ticket, info),
    onError: (err) => emit('error', err),
    onClose: () => emit('close'),
  }

  if (props.mode === 'embed' || props.trigger) {
    if (box.value) options.el = box.value
  }

  try {
    instance = HumanVerifySdk.create(options)
  } catch (error) {
    emit('error', {
      code: 'config',
      message: error instanceof Error ? error.message : '验证框初始化失败',
    })
    return
  }

  if (wantShow) {
    wantShow = false
    instance.show()
  }
}

onMounted(mount)

watch(
  () => [props.appId, props.apiBase, props.mode, props.trigger, props.theme, effectiveLang.value],
  mount,
)

onBeforeUnmount(() => {
  alive = false
  mountSeq += 1
  instance?.destroy()
  instance = null
})

defineExpose({
  /** 弹出验证框（脚本尚未加载完时会等加载完成后自动弹出） */
  show() {
    if (instance) instance.show()
    else wantShow = true
  },
  /** 业务失败后作废当前票据并回到初始状态 */
  reset() {
    instance?.reset()
  },
})
</script>

<template>
  <div ref="box"></div>
</template>
