<script setup lang="ts">
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartContainer, type ChartConfig } from '@/components/ui/chart'
import type { DashboardStatusCount } from '@/services/types/dashboard.type'
import { VisAxis, VisGroupedBar, VisXYContainer } from '@unovis/vue'
import { computed } from 'vue'

const props = defineProps<{ rows: DashboardStatusCount[] }>()

const chartConfig = {
  VALID: { label: '可导入', color: 'var(--chart-4)' },
  EXISTING: { label: '已存在', color: 'var(--chart-2)' },
  INVALID: { label: '异常', color: 'var(--chart-1)' },
} satisfies ChartConfig

interface Datum {
  index: number
  label: string
  count: number
  color: string
}

const data = computed<Datum[]>(() =>
  props.rows.map((item, index) => {
    const config = chartConfig[item.status as keyof typeof chartConfig]

    return {
      index,
      label: config?.label ?? item.status,
      count: item.count,
      color: config?.color ?? 'var(--muted-foreground)',
    }
  }),
)

const total = computed(() => props.rows.reduce((sum, item) => sum + item.count, 0))

function formatLabel(tick: number | Date): string {
  return data.value[Number(tick)]?.label ?? ''
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle class="text-base">导入行校验结果</CardTitle>
      <CardDescription>可见导入任务中的行校验统计，共 {{ total }} 行</CardDescription>
    </CardHeader>
    <CardContent class="px-2 pb-4 sm:px-6">
      <div v-if="data.length === 0" class="py-16 text-center text-sm text-muted-foreground">
        暂无导入明细
      </div>
      <ChartContainer v-else :config="chartConfig" class="h-[250px] w-full" :cursor="false">
        <VisXYContainer :data="data" :margin="{ left: 4, right: 12, top: 8, bottom: 24 }">
          <VisGroupedBar
            :x="(d: Datum) => d.index"
            :y="(d: Datum) => d.count"
            :color="(d: Datum) => d.color"
            :group-max-width="72"
            :rounded-corners="3"
          />
          <VisAxis
            type="x"
            :x="(d: Datum) => d.index"
            :tick-line="false"
            :domain-line="false"
            :tick-values="data.map((d) => d.index)"
            :tick-format="formatLabel"
          />
          <VisAxis type="y" :num-ticks="4" :tick-line="false" :domain-line="false" />
        </VisXYContainer>
      </ChartContainer>
    </CardContent>
  </Card>
</template>
