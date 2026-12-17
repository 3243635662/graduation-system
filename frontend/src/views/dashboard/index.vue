<script setup lang="ts">
/**
 * 工作台 /dashboard
 *
 * 面向全部角色：只展示后端按当前用户可见范围返回的真实统计数据。
 */
import { BasicPage } from '@/components/global-layout'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { getDashboardSummary } from '@/services/api/dashboard.api'
import type { DashboardSummary } from '@/services/types/dashboard.type'
import { RefreshCwIcon } from '@lucide/vue'
import { onMounted, ref, shallowRef } from 'vue'

import OverviewContent from './components/overview-content.vue'

const summary = shallowRef<DashboardSummary | null>(null)
const loading = ref(true)
const errorMessage = ref('')

async function load(): Promise<void> {
  loading.value = true
  errorMessage.value = ''

  try {
    summary.value = await getDashboardSummary()
  } catch (error) {
    summary.value = null
    errorMessage.value = error instanceof Error ? error.message : '加载工作台数据失败'
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  void load()
})
</script>

<template>
  <BasicPage title="工作台" description="按当前用户可见范围展示毕业设计管理的真实统计。" sticky>
    <template #actions>
      <Button variant="outline" :disabled="loading" @click="load">
        <RefreshCwIcon :class="loading && 'animate-spin'" />
        刷新
      </Button>
    </template>

    <Alert v-if="errorMessage" variant="destructive" class="mb-4">
      <AlertTitle>数据加载失败</AlertTitle>
      <AlertDescription>
        {{ errorMessage }}
        <Button variant="link" size="sm" class="px-1" @click="load">重试</Button>
      </AlertDescription>
    </Alert>

    <div v-else-if="loading" class="space-y-4" aria-busy="true">
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card v-for="index in 4" :key="index">
          <CardHeader class="space-y-0 pb-2"><Skeleton class="h-4 w-24" /></CardHeader>
          <CardContent><Skeleton class="h-8 w-16" /></CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader><Skeleton class="h-5 w-40" /></CardHeader>
        <CardContent><Skeleton class="h-56 w-full" /></CardContent>
      </Card>
    </div>

    <OverviewContent v-else-if="summary" :summary="summary" />

    <div v-else class="py-12 text-center text-sm text-muted-foreground">
      暂无可展示的工作台数据。
    </div>
  </BasicPage>
</template>
