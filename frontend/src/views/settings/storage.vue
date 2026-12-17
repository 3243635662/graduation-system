<script setup lang="ts">
/**
 * 兼容旧路径 /settings/storage：
 * 直接复用统一系统设置页并默认定位到「文件存储」分组。
 */
import SettingsIndex from './index.vue'
</script>

<template>
  <SettingsIndex default-section="storage" />
</template>
