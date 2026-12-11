<script setup lang="ts">
/**
 * 毕业批次概览插画。
 *
 * 与回收站插画同一套约定：无写死颜色，主体用 currentColor（由外层 text-primary 决定），
 * 纸张等浅色块用 var(--card)，因此 6 套主题与明暗模式下自动跟随。
 * 只保留一段轻微漂浮动画，纯 CSS，无 JS / 动画库依赖。
 */
</script>

<template>
  <svg
    class="batch-overview-illustration"
    viewBox="0 0 200 140"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <rect width="200" height="140" fill="transparent" />

    <g class="batch-overview-float">
      <!-- 底部柔和投影 -->
      <ellipse cx="104" cy="126" rx="72" ry="5" fill="currentColor" fill-opacity="0.12" />

      <!-- 后方纸张 -->
      <g stroke="currentColor" stroke-width="2" stroke-linejoin="round">
        <path
          d="M46 52C46 48.6863 48.6863 46 52 46H104L122 64V110C122 113.3136 119.3136 116 116 116H52C48.6863 116 46 113.3136 46 110V52Z"
          fill="currentColor"
          fill-opacity="0.18"
        />
        <path d="M104 46V58C104 61.3137 106.6863 64 110 64H122L104 46Z" fill="var(--card)" />
        <g stroke-opacity="0.5" stroke-width="2" stroke-linecap="round">
          <line x1="58" y1="76" x2="104" y2="76" />
          <line x1="58" y1="86" x2="98" y2="86" />
          <line x1="58" y1="96" x2="92" y2="96" />
        </g>
      </g>

      <!-- 前方表单卡片 -->
      <g stroke="currentColor" stroke-width="2" stroke-linejoin="round">
        <rect x="80" y="58" width="76" height="58" rx="6" fill="var(--card)" />
        <line x1="92" y1="74" x2="144" y2="74" stroke-opacity="0.55" stroke-linecap="round" />
        <line x1="92" y1="86" x2="132" y2="86" stroke-opacity="0.55" stroke-linecap="round" />
        <line x1="92" y1="98" x2="124" y2="98" stroke-opacity="0.55" stroke-linecap="round" />
      </g>

      <!-- 学士帽 -->
      <g stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
        <path d="M62 38L104 20L146 38L104 56L62 38Z" fill="currentColor" fill-opacity="0.42" />
        <path d="M82 48V62C82 65 92 70 104 70C116 70 126 65 126 62V48" fill="var(--card)" />
        <path d="M146 38V58" />
        <circle cx="146" cy="62" r="3" fill="currentColor" stroke="none" />
      </g>

      <!-- 完成勾标 -->
      <circle cx="164" cy="100" r="15" fill="var(--card)" stroke="currentColor" stroke-width="2" />
      <path
        d="M157 100L162 105L171 95"
        stroke="currentColor"
        stroke-width="2.4"
        stroke-linecap="round"
        stroke-linejoin="round"
      />

      <!-- 装饰星点 -->
      <path
        d="M28 74 Q28 80 34 80 Q28 80 28 86 Q28 80 22 80 Q28 80 28 74 Z"
        fill="currentColor"
        fill-opacity="0.5"
      />
      <circle cx="172" cy="40" r="3" fill="currentColor" fill-opacity="0.45" />
    </g>
  </svg>
</template>

<style scoped>
/* 单段轻微漂浮，保持与回收站插画同一节奏 */
.batch-overview-float {
  transform-box: view-box;
  transform-origin: 104px 70px;
  animation: batch-overview-float 5.6s ease-in-out infinite alternate;
}

@keyframes batch-overview-float {
  from {
    transform: translateY(2px) rotate(-1deg);
  }

  to {
    transform: translateY(-4px) rotate(1deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .batch-overview-float {
    animation: none;
  }
}
</style>
