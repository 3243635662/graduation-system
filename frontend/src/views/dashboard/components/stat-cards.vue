<script setup lang="ts">
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { DashboardSummary } from '@/services/types/dashboard.type'
import { computed } from 'vue'

const props = defineProps<{ summary: DashboardSummary }>()

const cards = computed(() => [
  {
    title: '用户总数',
    value: props.summary.users.total,
    description: '可见范围内未删除的账号',
  },
  {
    title: '活跃用户',
    value: props.summary.users.active,
    description: '状态为 ACTIVE 的账号',
  },
  {
    title: '学生档案',
    value: props.summary.students,
    description: '当前可见的学生数量',
  },
  {
    title: '教职工档案',
    value: props.summary.personnel,
    description: '当前可见的教职工数量',
  },
])
</script>

<template>
  <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
    <Card v-for="card in cards" :key="card.title">
      <CardHeader class="space-y-0 pb-2">
        <CardTitle class="text-sm font-medium text-muted-foreground">{{ card.title }}</CardTitle>
      </CardHeader>
      <CardContent>
        <div class="text-2xl font-semibold tabular-nums">
          {{ card.value.toLocaleString('zh-CN') }}
        </div>
        <CardDescription class="mt-1 text-xs">{{ card.description }}</CardDescription>
      </CardContent>
    </Card>
  </div>
</template>
