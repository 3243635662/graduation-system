<script setup lang="ts">
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartContainer, type ChartConfig } from '@/components/ui/chart'
import type { DashboardFileProviderStat } from '@/services/types/dashboard.type'
import { VisDonut, VisSingleContainer } from '@unovis/vue'
import { computed } from 'vue'

const props = defineProps<{ files: DashboardFileProviderStat[] }>()

const chartConfig = {
  LOCAL: { label: '本地磁盘', color: 'var(--chart-2)' },
  QINIU_S3: { label: '七牛云', color: 'var(--chart-5)' },
} satisfies ChartConfig

interface Datum {
  provider: string
  label: string
  bytes: number
  count: number
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'

  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)

  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

const data = computed<Datum[]>(() =>
  props.files.map((item) => ({
    provider: item.provider,
    label: chartConfig[item.provider]?.label ?? item.provider,
    bytes: Number(item.bytes),
    count: item.count,
  })),
)

const totalBytes = computed(() => data.value.reduce((sum, item) => sum + item.bytes, 0))

function colorFor(item: Datum): string {
  return chartConfig[item.provider as keyof typeof chartConfig]?.color ?? 'var(--muted-foreground)'
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle class="text-base">文件存储占用</CardTitle>
      <CardDescription>按文件记录中的实际位置统计，不随默认存储切换改变</CardDescription>
    </CardHeader>
    <CardContent class="space-y-4">
      <div v-if="data.length === 0" class="py-16 text-center text-sm text-muted-foreground">
        暂无文件记录
      </div>
      <template v-else>
        <ChartContainer :config="chartConfig" class="mx-auto h-[200px] w-full">
          <VisSingleContainer :data="data" class="h-full w-full">
            <VisDonut
              :value="(d: Datum) => d.bytes"
              :color="colorFor"
              :arc-width="20"
              :pad-angle="0.02"
              :central-label="formatBytes(totalBytes)"
              central-sub-label="总占用"
            />
          </VisSingleContainer>
        </ChartContainer>
        <ul class="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <li v-for="item in data" :key="item.provider" class="flex items-center gap-2">
            <span
              class="size-2 shrink-0 rounded-full"
              :style="{ backgroundColor: colorFor(item) }"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate text-muted-foreground">
              {{ item.label }} · {{ item.count }} 个
            </span>
            <span class="tabular-nums font-medium">{{ formatBytes(item.bytes) }}</span>
          </li>
        </ul>
      </template>
    </CardContent>
  </Card>
</template>
