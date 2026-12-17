<script setup lang="ts">
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartContainer, type ChartConfig } from '@/components/ui/chart'
import type { DashboardStatusCount } from '@/services/types/dashboard.type'
import { VisDonut, VisSingleContainer } from '@unovis/vue'
import { computed } from 'vue'

const props = defineProps<{ batches: DashboardStatusCount[] }>()

const chartConfig = {
  DRAFT: { label: '草稿', color: 'var(--chart-1)' },
  UPCOMING: { label: '待开始', color: 'var(--chart-2)' },
  ACTIVE: { label: '进行中', color: 'var(--chart-3)' },
  COMPLETED: { label: '已完成', color: 'var(--chart-4)' },
  ARCHIVED: { label: '已归档', color: 'var(--chart-5)' },
} satisfies ChartConfig

interface Datum {
  status: string
  label: string
  count: number
}

const data = computed<Datum[]>(() =>
  props.batches
    .filter((item) => item.count > 0)
    .map((item) => ({
      status: item.status,
      label: chartConfig[item.status as keyof typeof chartConfig]?.label ?? item.status,
      count: item.count,
    })),
)

const total = computed(() => props.batches.reduce((sum, item) => sum + item.count, 0))

function colorFor(item: Datum): string {
  return chartConfig[item.status as keyof typeof chartConfig]?.color ?? 'var(--muted-foreground)'
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle class="text-base">毕业批次状态</CardTitle>
      <CardDescription>可见范围内各状态的批次数量</CardDescription>
    </CardHeader>
    <CardContent class="space-y-4">
      <div v-if="data.length === 0" class="py-16 text-center text-sm text-muted-foreground">
        暂无批次数据
      </div>
      <template v-else>
        <ChartContainer :config="chartConfig" class="mx-auto h-[200px] w-full">
          <VisSingleContainer :data="data" class="h-full w-full">
            <VisDonut
              :value="(d: Datum) => d.count"
              :color="colorFor"
              :arc-width="20"
              :pad-angle="0.02"
              :central-label="String(total)"
              central-sub-label="批次总数"
            />
          </VisSingleContainer>
        </ChartContainer>
        <ul class="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
          <li v-for="item in data" :key="item.status" class="flex items-center gap-2">
            <span
              class="size-2 shrink-0 rounded-full"
              :style="{ backgroundColor: colorFor(item) }"
              aria-hidden="true"
            />
            <span class="min-w-0 flex-1 truncate text-muted-foreground">{{ item.label }}</span>
            <span class="tabular-nums font-medium">{{ item.count }}</span>
          </li>
        </ul>
      </template>
    </CardContent>
  </Card>
</template>
