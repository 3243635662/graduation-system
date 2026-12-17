<script setup lang="ts">
import type {
  DashboardFileProviderStat,
  DashboardStatusCount,
} from '@/services/types/dashboard.type'

import BatchStatusChart from './batch-status-chart.vue'
import ImportRowsChart from './import-rows-chart.vue'
import StorageChart from './storage-chart.vue'

defineProps<{
  batches: DashboardStatusCount[]
  importRows: DashboardStatusCount[]
  files: DashboardFileProviderStat[]
}>()
</script>

<template>
  <div class="grid gap-4 lg:grid-cols-3">
    <BatchStatusChart :batches="batches" />
    <ImportRowsChart :rows="importRows" />
    <StorageChart :files="files" />
  </div>
</template>
