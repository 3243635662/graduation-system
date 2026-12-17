<script setup lang="ts">
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  ChartContainer,
  ChartCrosshair,
  ChartTooltip,
  ChartTooltipContent,
  componentToString,
  type ChartConfig,
} from '@/components/ui/chart'
import type { DashboardTrendPoint } from '@/services/types/dashboard.type'
import { VisArea, VisAxis, VisLine, VisXYContainer } from '@unovis/vue'
import { computed } from 'vue'

const props = defineProps<{ points: DashboardTrendPoint[] }>()

interface TrendDatum {
  date: Date
  count: number
}

const chartConfig = {
  imports: { label: '导入任务数', color: 'var(--chart-1)' },
} satisfies ChartConfig

const data = computed<TrendDatum[]>(() =>
  props.points.map((point) => ({ date: new Date(`${point.date}T00:00:00Z`), count: point.count })),
)

const total = computed(() => props.points.reduce((sum, point) => sum + point.count, 0))

const crosshairTemplate = componentToString(chartConfig, ChartTooltipContent, {
  labelFormatter: (value: number | Date) =>
    new Date(value).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' }),
})

function formatDateTick(value: number | Date): string {
  return new Date(value).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle class="text-base">导入任务趋势</CardTitle>
      <CardDescription>近 {{ points.length }} 天创建的导入任务，共 {{ total }} 次</CardDescription>
    </CardHeader>
    <CardContent class="px-2 pb-4 sm:px-6">
      <div v-if="data.length === 0" class="py-16 text-center text-sm text-muted-foreground">
        暂无导入记录
      </div>
      <ChartContainer v-else :config="chartConfig" class="h-[250px] w-full" :cursor="false">
        <VisXYContainer :data="data" :margin="{ left: 4, right: 12, top: 8, bottom: 24 }">
          <VisArea
            :x="(d: TrendDatum) => d.date"
            :y="(d: TrendDatum) => d.count"
            :color="chartConfig.imports.color"
            :opacity="0.25"
          />
          <VisLine
            :x="(d: TrendDatum) => d.date"
            :y="(d: TrendDatum) => d.count"
            :color="chartConfig.imports.color"
            :line-width="2"
          />
          <VisAxis
            type="x"
            :x="(d: TrendDatum) => d.date"
            :tick-line="false"
            :domain-line="false"
            :grid-line="false"
            :num-ticks="6"
            :tick-format="formatDateTick"
          />
          <VisAxis type="y" :num-ticks="4" :tick-line="false" :domain-line="false" />
          <ChartTooltip />
          <ChartCrosshair :template="crosshairTemplate" />
        </VisXYContainer>
      </ChartContainer>
    </CardContent>
  </Card>
</template>
