<script setup lang="ts">
/**
 * 系统设置 /settings
 *
 * 采用经典 App / 网站设置页的「左侧分组导航 + 右侧设置面板」结构：
 * - 文件存储：切换新上传文件的默认存储位置（本地磁盘 / 七牛云存储）；
 * - 数据与台账说明：快速区分底层「文件记录」与业务「导入记录」。
 *
 * 外观、主题与语言由顶部右侧的 ThemePopover / ToggleMode / LanguageChange 提供，此处不再重复。
 */
import { BasicPage } from '@/components/global-layout'
import RefreshButton from '@/components/refresh-button.vue'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { getCaptchaSettings, updateCaptchaSettings } from '@/services/api/settings.api'
import { useAuthStore } from '@/stores/auth'
import { useCaptchaSettingsStore } from '@/stores/captcha-settings'
import { useStoragePreferenceStore } from '@/stores/storage-preference'
import { RoleCode, type StorageProviderCode } from '@graduation/shared'
import { ArchiveIcon, CloudIcon, HardDriveIcon, InfoIcon, ShieldCheckIcon } from '@lucide/vue'
import { storeToRefs } from 'pinia'
import type { Component } from 'vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'

type SettingsSection = 'storage' | 'captcha' | 'about'

const props = withDefaults(
  defineProps<{
    defaultSection?: SettingsSection
  }>(),
  {
    defaultSection: 'storage',
  },
)

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const captchaSettingsStore = useCaptchaSettingsStore()

/** 行为验证码开关仅对学校管理员账号可见/可操作 */
const isSchoolAdmin = computed(
  () => authStore.user?.roles.some((role) => role.code === RoleCode.SCHOOL_ADMIN) ?? false,
)

function normalizeSection(value: unknown): SettingsSection {
  if (value === 'captcha') return isSchoolAdmin.value ? 'captcha' : 'storage'
  if (value === 'about') return 'about'
  if (value === 'storage') return 'storage'

  return props.defaultSection === 'captcha' && !isSchoolAdmin.value
    ? 'storage'
    : props.defaultSection
}

const activeSection = ref<SettingsSection>(
  normalizeSection(route.query.section ?? props.defaultSection),
)

watch(
  () => route.query.section,
  (val) => {
    if (val === 'storage' || val === 'captcha' || val === 'about') {
      activeSection.value = normalizeSection(val)
    }
  },
)

function selectSection(section: SettingsSection): void {
  if (section === 'captcha' && !isSchoolAdmin.value) return
  activeSection.value = section
  void router.replace({ query: { ...route.query, section } })
}

const navItems = computed<
  Array<{
    id: SettingsSection
    label: string
    description: string
    icon: Component
  }>
>(() => {
  const items: Array<{
    id: SettingsSection
    label: string
    description: string
    icon: Component
  }> = [
    {
      id: 'storage',
      label: '文件存储',
      description: '切换本地磁盘或云端对象存储',
      icon: HardDriveIcon,
    },
  ]

  if (isSchoolAdmin.value) {
    items.push({
      id: 'captcha',
      label: '行为验证码',
      description: '全局启用或关闭行为验证码校验',
      icon: ShieldCheckIcon,
    })
  }

  items.push({
    id: 'about',
    label: '台账与说明',
    description: '文件记录与导入记录的定位说明',
    icon: InfoIcon,
  })

  return items
})

// ——————————————————————————————————————————————
// 文件存储方式
// ——————————————————————————————————————————————

const storagePreference = useStoragePreferenceStore()
const { settings, loading: storageLoading, saving: storageSaving } = storeToRefs(storagePreference)
const selectedProvider = ref<StorageProviderCode>('LOCAL')

const storageOptions = [
  {
    value: 'LOCAL' as const,
    title: '本地磁盘（LOCAL）',
    description: '文件保存在后端本地私有目录，适合开发调试与单机部署。',
    icon: HardDriveIcon,
  },
  {
    value: 'QINIU_S3' as const,
    title: '七牛云存储（QINIU_S3）',
    description: '通过七牛 S3 兼容接口保存，适合多实例部署与持久化归档。',
    icon: CloudIcon,
  },
]

async function loadStorage(): Promise<void> {
  try {
    await storagePreference.load()
    selectedProvider.value = storagePreference.provider
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '加载存储设置失败')
  }
}

function isProviderAvailable(provider: StorageProviderCode): boolean {
  return settings.value?.availableProviders.includes(provider) ?? false
}

async function saveStorage(): Promise<void> {
  if (!settings.value || storageSaving.value) return
  if (selectedProvider.value === settings.value.provider) return
  if (!isProviderAvailable(selectedProvider.value)) {
    toast.error('该存储方式尚未配置完整，无法切换')
    return
  }

  try {
    await storagePreference.setProvider(selectedProvider.value)
    toast.success('存储方式已切换，后续新上传将使用新的存储位置')
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '切换存储方式失败')
    await loadStorage()
  }
}

onMounted(() => {
  void loadStorage()
  if (isSchoolAdmin.value) void loadCaptcha()
})

function handleRefresh(): void {
  if (activeSection.value === 'captcha' && isSchoolAdmin.value) {
    void loadCaptcha()
    return
  }

  void loadStorage()
}

// ——————————————————————————————————————————————
// 行为验证码全局开关（仅学校管理员）
// ——————————————————————————————————————————————

const captchaEnabled = ref(false)
const captchaLoading = ref(false)
const captchaSaving = ref(false)

async function loadCaptcha(): Promise<void> {
  if (!isSchoolAdmin.value) return

  captchaLoading.value = true
  try {
    const result = await getCaptchaSettings()
    captchaEnabled.value = result.enabled
    captchaSettingsStore.setEnabled(result.enabled)
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '加载行为验证码设置失败')
  } finally {
    captchaLoading.value = false
  }
}

async function toggleCaptcha(value: boolean): Promise<void> {
  if (!isSchoolAdmin.value || captchaSaving.value) return

  const previous = captchaEnabled.value
  captchaEnabled.value = value
  captchaSaving.value = true

  try {
    const result = await updateCaptchaSettings(value)
    captchaEnabled.value = result.enabled
    captchaSettingsStore.setEnabled(result.enabled)
    toast.success(result.enabled ? '行为验证码已启用' : '行为验证码已关闭')
  } catch (error) {
    captchaEnabled.value = previous
    toast.error(error instanceof Error ? error.message : '保存行为验证码设置失败')
  } finally {
    captchaSaving.value = false
  }
}

function handleCaptchaSwitch(value: boolean | 'indeterminate'): void {
  void toggleCaptcha(value === true)
}

watch(isSchoolAdmin, (value) => {
  if (value) {
    void loadCaptcha()
    return
  }

  if (activeSection.value === 'captcha') {
    activeSection.value = 'storage'
    void router.replace({ query: { ...route.query, section: 'storage' } })
  }
})
</script>

<template>
  <BasicPage title="系统设置" description="集中管理文件存储策略、行为验证码与系统台账说明。">
    <template #actions>
      <RefreshButton
        v-if="activeSection !== 'about'"
        :loading="activeSection === 'captcha' ? captchaLoading : storageLoading"
        @click="handleRefresh"
      />
    </template>
    <div class="mx-auto flex w-full max-w-5xl flex-col gap-6 lg:flex-row lg:items-start">
      <!-- 左侧设置分类导航 -->
      <aside class="w-full shrink-0 lg:w-60">
        <nav class="flex flex-row gap-1.5 overflow-x-auto pb-1 lg:flex-col lg:pb-0">
          <button
            v-for="item in navItems"
            :key="item.id"
            type="button"
            class="flex shrink-0 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors"
            :class="
              activeSection === item.id
                ? 'border-primary/30 bg-primary/8 text-foreground'
                : 'border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground'
            "
            @click="selectSection(item.id)"
          >
            <component
              :is="item.icon"
              class="mt-0.5 size-4 shrink-0"
              :class="activeSection === item.id ? 'text-primary' : ''"
            />
            <span class="min-w-0">
              <span class="block text-sm font-medium leading-tight">{{ item.label }}</span>
              <span class="mt-0.5 hidden text-xs text-muted-foreground lg:block">
                {{ item.description }}
              </span>
            </span>
          </button>
        </nav>
      </aside>

      <!-- 右侧设置内容区 -->
      <div class="min-w-0 flex-1 space-y-6">
        <!-- 分组 1：文件存储 -->
        <Card v-if="activeSection === 'storage'">
          <CardHeader>
            <div>
              <CardTitle class="text-base">文件存储位置</CardTitle>
              <CardDescription class="mt-1">
                切换「新上传文件」的默认存储介质；历史已上传文件始终按原位置读取，不会因切换而失效。
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent class="flex flex-col gap-3">
            <button
              v-for="option in storageOptions"
              :key="option.value"
              type="button"
              class="flex w-full cursor-pointer items-start gap-3 rounded-lg border p-4 text-left transition-colors hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-60"
              :class="
                selectedProvider === option.value ? 'border-primary bg-primary/5' : 'border-border'
              "
              :disabled="!isProviderAvailable(option.value) || storageSaving"
              @click="selectedProvider = option.value"
            >
              <component :is="option.icon" class="mt-0.5 size-5 shrink-0 text-muted-foreground" />
              <span class="min-w-0 flex-1">
                <span class="flex flex-wrap items-center gap-2">
                  <span class="font-medium">{{ option.title }}</span>
                  <Badge v-if="settings?.provider === option.value" variant="secondary">
                    当前使用
                  </Badge>
                  <Badge v-if="!isProviderAvailable(option.value)" variant="outline">未配置</Badge>
                </span>
                <span class="mt-1 block text-sm text-muted-foreground">
                  {{ option.description }}
                </span>
              </span>
            </button>

            <Alert v-if="settings && !settings.qiniuConfigured">
              <InfoIcon class="size-4" />
              <AlertTitle class="text-xs font-medium">七牛云存储尚未就绪</AlertTitle>
              <AlertDescription class="text-xs">
                如需启用七牛云存储，请在后端环境变量中配置
                <code class="font-mono">QINIU_ACCESS_KEY</code>、
                <code class="font-mono">QINIU_SECRET_KEY</code>、
                <code class="font-mono">QINIU_BUCKET</code>、
                <code class="font-mono">QINIU_REGION</code> 与
                <code class="font-mono">QINIU_ENDPOINT</code>。
              </AlertDescription>
            </Alert>

            <Separator class="my-1" />

            <div class="flex items-center justify-between gap-3">
              <p class="text-xs text-muted-foreground">切换操作将写入系统审计日志。</p>
              <Button
                :disabled="
                  storageLoading ||
                  storageSaving ||
                  !settings ||
                  selectedProvider === settings.provider
                "
                @click="saveStorage"
              >
                {{ storageSaving ? '保存中…' : '保存存储设置' }}
              </Button>
            </div>
          </CardContent>
        </Card>

        <!-- 分组 2：行为验证码（仅学校管理员可见） -->
        <Card v-else-if="activeSection === 'captcha' && isSchoolAdmin">
          <CardHeader>
            <div>
              <CardTitle class="text-base">行为验证码</CardTitle>
              <CardDescription class="mt-1">
                全局控制登录、注册、发送邮箱验证码等场景是否启用行为验证码验证。
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent class="flex flex-col gap-4">
            <div class="flex items-start justify-between gap-4 rounded-lg border p-4">
              <div class="space-y-1">
                <p class="text-sm font-medium">启用行为验证码</p>
                <p class="text-xs leading-relaxed text-muted-foreground">
                  开启后，登录、注册、找回/修改密码、换绑邮箱等场景需要先完成安全验证；
                  关闭后上述场景将直接跳过验证码。
                </p>
              </div>
              <Switch
                :model-value="captchaEnabled"
                :disabled="captchaLoading || captchaSaving"
                aria-label="启用行为验证码"
                @update:model-value="handleCaptchaSwitch"
              />
            </div>

            <Alert v-if="!captchaEnabled && !captchaLoading">
              <InfoIcon class="size-4" />
              <AlertTitle class="text-xs font-medium">行为验证码当前已关闭</AlertTitle>
              <AlertDescription class="text-xs">
                访客在登录、注册与发送邮箱验证码时将不再弹出验证码，存在被批量请求的风险，请按需开启。
              </AlertDescription>
            </Alert>

            <p class="text-xs text-muted-foreground">
              此开关仅学校管理员可见并可操作，修改操作将写入系统审计日志。
            </p>
          </CardContent>
        </Card>

        <!-- 分组 3：台账与说明 -->
        <Card v-else>
          <CardHeader>
            <CardTitle class="text-base">「文件记录」与「导入记录」的区别</CardTitle>
            <CardDescription>
              系统将底层存储运维台账与上层业务导入审计分离，避免两者混淆。
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-4 text-sm">
            <div class="rounded-lg border p-4">
              <div class="flex items-center justify-between gap-2">
                <span class="flex items-center gap-2 font-medium">
                  <ArchiveIcon class="size-4 text-muted-foreground" />
                  文件记录（底层物理存储台账）
                </span>
                <Button variant="outline" size="sm" @click="router.push('/settings/files')">
                  前往查看
                </Button>
              </div>
              <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                面向存储运维管理：记录真实落盘或上传到七牛云的物理文件（如论文终稿、开题报告、答辩材料、以及持久化存档的批次导入源文件），用于核查存储占用与安全清理物理对象。
              </p>
            </div>

            <div class="rounded-lg border p-4">
              <div class="flex items-center gap-2 font-medium">
                <ShieldCheckIcon class="size-4 text-muted-foreground" />
                导入记录（各业务模块内的导入任务台账）
              </div>
              <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                面向教务/管理员业务追溯：保留在「组织架构」「教职工档案」「学生档案」「毕业批次」各自的导入工作台右上角，记录每次批量导入的总行数、成功/跳过/异常统计、逐行错误原因与回溯详情。普通导入在校验后直接落库、不额外占用云存储空间时，不会产生「文件记录」。
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  </BasicPage>
</template>
