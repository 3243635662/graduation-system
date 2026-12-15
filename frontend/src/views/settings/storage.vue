<script setup lang="ts">
/**
 * 存储设置 /settings/storage
 *
 * 仅学校超级管理员可见：切换「新上传」使用的文件存储方式。
 * 历史文件始终按 FileObject.provider 读取，不受切换影响。
 */
import { BasicPage } from '@/components/global-layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useStoragePreferenceStore } from '@/stores/storage-preference'
import type { StorageProviderCode } from '@graduation/shared'
import { CloudIcon, HardDriveIcon, RefreshCwIcon } from '@lucide/vue'
import { storeToRefs } from 'pinia'
import { onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'

const storagePreference = useStoragePreferenceStore()
const { settings, loading, saving } = storeToRefs(storagePreference)
const selected = ref<StorageProviderCode>('LOCAL')

const options = [
  {
    value: 'LOCAL' as const,
    title: '本地磁盘',
    description: '文件保存在后端本地私有目录，适合开发与单机部署。',
    icon: HardDriveIcon,
  },
  {
    value: 'QINIU_S3' as const,
    title: '七牛云存储',
    description: '通过七牛 S3 兼容接口保存，适合演示环境或多实例部署。',
    icon: CloudIcon,
  },
]

async function load(): Promise<void> {
  try {
    await storagePreference.load()
    selected.value = storagePreference.provider
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '加载存储设置失败')
  }
}

function isAvailable(provider: StorageProviderCode): boolean {
  return settings.value?.availableProviders.includes(provider) ?? false
}

async function save(): Promise<void> {
  if (!settings.value || saving.value) return
  if (selected.value === settings.value.provider) return
  if (!isAvailable(selected.value)) {
    toast.error('该存储方式尚未配置完整，无法切换')
    return
  }

  try {
    await storagePreference.setProvider(selected.value)
    toast.success('存储方式已切换，后续新上传将使用新的存储位置')
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '切换存储方式失败')
    await load()
  }
}

onMounted(load)
</script>

<template>
  <BasicPage title="存储设置" description="切换新上传文件的默认存储位置，操作会记录审计日志。">
    <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Card>
        <CardHeader class="flex-row items-start justify-between gap-3 space-y-0">
          <div>
            <CardTitle class="text-base">文件存储方式</CardTitle>
            <CardDescription class="mt-1">
              切换只影响之后的新上传；已上传文件仍按原位置读取，不会因为切换而丢失。
            </CardDescription>
          </div>
          <Button variant="ghost" size="icon-sm" :disabled="loading" @click="load">
            <RefreshCwIcon />
          </Button>
        </CardHeader>
        <CardContent class="flex flex-col gap-3">
          <button
            v-for="option in options"
            :key="option.value"
            type="button"
            class="flex w-full items-start gap-3 rounded-lg border p-4 text-left transition-colors hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-60"
            :class="selected === option.value ? 'border-primary bg-primary/5' : 'border-border'"
            :disabled="!isAvailable(option.value) || saving"
            @click="selected = option.value"
          >
            <component :is="option.icon" class="mt-0.5 size-5 shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2">
                <span class="font-medium">{{ option.title }}</span>
                <Badge v-if="settings?.provider === option.value" variant="secondary"
                  >当前使用</Badge
                >
                <Badge v-if="!isAvailable(option.value)" variant="outline">未配置</Badge>
              </span>
              <span class="mt-1 block text-sm text-muted-foreground">{{ option.description }}</span>
            </span>
          </button>

          <p v-if="settings && !settings.qiniuConfigured" class="text-xs text-muted-foreground">
            七牛云未就绪：请在后端环境中配置 STORAGE_DEFAULT_PROVIDER、QINIU_ACCESS_KEY、
            QINIU_SECRET_KEY、QINIU_BUCKET、QINIU_REGION 与 QINIU_ENDPOINT。
          </p>

          <div class="flex justify-end pt-2">
            <Button
              :disabled="loading || saving || !settings || selected === settings.provider"
              @click="save"
            >
              {{ saving ? '保存中…' : '保存设置' }}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  </BasicPage>
</template>
