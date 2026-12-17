<script setup lang="ts">
import type { DashboardSummary } from '@/services/types/dashboard.type'

import ImportTrendChart from './import-trend-chart.vue'
import RecentRecords from './recent-records.vue'
import StatCards from './stat-cards.vue'
import StatusBreakdown from './status-breakdown.vue'

defineProps<{ summary: DashboardSummary }>()
</script>

<template>
  <div class="space-y-4">
    <StatCards :summary="summary" />
    <ImportTrendChart :points="summary.importTrend" />
    <StatusBreakdown
      :batches="summary.batches"
      :import-rows="summary.importRows"
      :files="summary.files"
    />
    <RecentRecords :audit-logs="summary.recentAuditLogs" :import-jobs="summary.recentImportJobs" />
  </div>
</template>
