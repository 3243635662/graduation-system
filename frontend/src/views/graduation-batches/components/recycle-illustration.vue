<script setup lang="ts">
/**
 * 回收站规则条插画。
 *
 * 无写死颜色：主体用 currentColor（由外层 recycle-notice-accent 按当前主题推导），
 * 纸张/表盘等浅色块用 var(--card)，因此 6 套主题与明暗模式下都会自动跟随。
 * 通过 class 透传到根 svg，尺寸与位置由使用方控制。
 */
</script>

<template>
  <svg
    class="illustration-svg"
    viewBox="0 0 260 170"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <!-- 透明底板：让整块 SVG 区域都能命中 hover，而不只是色块本身 -->
    <rect width="260" height="170" fill="transparent" />

    <!-- 底部柔和投影 -->
    <ellipse cx="130" cy="150" rx="95" ry="6" fill="currentColor" fill-opacity="0.12" />

    <!-- 左侧漂浮小文件夹：外层 g 负责动效，内层 g 保留静态定位 -->
    <g class="illustration-float illustration-float-a">
      <g
        transform="translate(26, 22) rotate(-8)"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      >
        <path
          d="M2 8C2 5.79086 3.79086 4 6 4H16L20 8H34C36.2091 8 38 9.79086 38 12V28C38 30.2091 36.2091 32 34 32H6C3.79086 32 2 30.2091 2 28V8Z"
          fill="currentColor"
          fill-opacity="0.35"
        />
        <path
          d="M4 12C4 10.3431 5.34315 9 7 9H37C38.6569 9 40 10.3431 40 12L37 29C36.7 30.8 35.3 32 33.5 32H6C4.34315 32 3 30.6569 3 29L4 12Z"
          fill="var(--card)"
        />
      </g>
    </g>

    <!-- 右上角循环刷新箭头 -->
    <g
      class="illustration-refresh"
      stroke="currentColor"
      stroke-opacity="0.7"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M192 26C195 19 202 15 210 16C216 17 221 21 223 27" />
      <polyline points="217 26 223 28 225 22" />
      <path d="M222 36C219 43 212 47 204 46C198 45 193 41 191 35" />
      <polyline points="197 36 191 34 189 40" />
    </g>

    <!-- 左右装饰四角星：两条动画错峰，形成呼吸闪烁 -->
    <path
      class="illustration-star illustration-star-a"
      d="M24 72 Q24 80 32 80 Q24 80 24 88 Q24 80 16 80 Q24 80 24 72 Z"
      fill="currentColor"
      fill-opacity="0.45"
    />
    <path
      class="illustration-star illustration-star-b"
      d="M225 68 Q225 75 232 75 Q225 75 225 82 Q225 75 218 75 Q225 75 225 68 Z"
      fill="currentColor"
      fill-opacity="0.45"
    />

    <!-- 主文件夹背板 -->
    <path
      d="M76 58C76 53.5817 79.5817 50 84 50H182C186.418 50 190 53.5817 190 58V135H76V58Z"
      fill="currentColor"
      fill-opacity="0.32"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linejoin="round"
    />

    <!-- 夹在中间的主文档：外层 g 承载弹跳动效 -->
    <g class="illustration-doc" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round">
      <path d="M89 22C89 17.5817 92.5817 14 97 14H156L175 33V88H89V22Z" fill="var(--card)" />
      <path
        d="M156 14V28C156 30.7614 158.239 33 161 33H175L156 14Z"
        fill="currentColor"
        fill-opacity="0.28"
        stroke-width="2"
      />
      <rect x="102" y="28" width="32" height="10" rx="2" fill="currentColor" fill-opacity="0.3" />
      <g stroke-opacity="0.5" stroke-width="2.5" stroke-linecap="round">
        <line x1="102" y1="48" x2="158" y2="48" />
        <line x1="102" y1="58" x2="150" y2="58" />
        <line x1="102" y1="68" x2="140" y2="68" />
      </g>
    </g>

    <!-- 主文件夹前盖：hover 时整片沿左侧铰链掀起 -->
    <g class="illustration-lid">
      <path
        d="M68 72C68 67.5817 71.5817 64 76 64H106C109 64 111.5 65.5 113.5 68L118.5 74C120.5 76.5 123 78 126 78H190C194.418 78 198 81.5817 198 86L191 140C190.4 144.5 186.6 148 182 148H84C79.4 148 75.6 144.5 75 140L68 72Z"
        fill="currentColor"
        fill-opacity="0.45"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linejoin="round"
      />
      <path
        d="M73 68H105C107.5 68 109.5 69 111.5 71.5L116.5 77.5C118.5 80 121 81.5 124.5 81.5H192"
        stroke="var(--card)"
        stroke-opacity="0.85"
        stroke-width="2"
        stroke-linecap="round"
      />
    </g>

    <!-- 文件夹中央循环回收标志：外层 g 承载脉冲动效，内层保留静态定位 -->
    <g class="illustration-recycle">
      <g
        transform="translate(133, 113)"
        fill="var(--card)"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linejoin="round"
      >
        <path
          d="M-9 -14 L-3 -22 L5 -22 L11 -13 L14 -15 L10 -6 L1 -8 L4 -10 L1 -15 L-4 -15 L-9 -14 Z"
        />
        <path d="M13 -2 L19 7 L15 14 L5 14 L5 18 L-2 11 L5 4 L5 8 L11 8 L14 3 L13 -2 Z" />
        <path d="M-6 14 L-16 14 L-20 7 L-15 -2 L-18 -4 L-9 -6 L-6 3 L-9 1 L-12 6 L-9 10 L-6 14 Z" />
      </g>
    </g>

    <!-- 左下角怀表/计时器 -->
    <g transform="translate(55, 126)">
      <g stroke="currentColor" stroke-width="1.8">
        <rect x="-4" y="-33" width="8" height="5" rx="1.5" fill="currentColor" fill-opacity="0.4" />
        <rect x="-7" y="-37" width="14" height="5" rx="2" fill="currentColor" fill-opacity="0.55" />
        <rect
          x="17"
          y="-26"
          width="6"
          height="5"
          rx="1.5"
          transform="rotate(35 17 -26)"
          fill="currentColor"
          fill-opacity="0.4"
        />
      </g>
      <circle
        cx="0"
        cy="0"
        r="27"
        fill="currentColor"
        fill-opacity="0.5"
        stroke="currentColor"
        stroke-width="2.2"
      />
      <circle cx="0" cy="0" r="20" fill="var(--card)" stroke="currentColor" stroke-width="1.8" />
      <g stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
        <line x1="0" y1="-16" x2="0" y2="-13" />
        <line x1="0" y1="13" x2="0" y2="16" />
        <line x1="-16" y1="0" x2="-13" y2="0" />
        <line x1="13" y1="0" x2="16" y2="0" />
        <line x1="11" y1="-11" x2="9" y2="-9" />
        <line x1="-11" y1="11" x2="-9" y2="9" />
        <line x1="-11" y1="-11" x2="-9" y2="-9" />
        <line x1="11" y1="11" x2="9" y2="9" />
      </g>
      <path
        class="illustration-hand"
        d="M0 -10V0L7 5"
        stroke="currentColor"
        stroke-width="2.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        class="illustration-second-hand"
        d="M0 2V-13"
        stroke="currentColor"
        stroke-opacity="0.85"
        stroke-width="1.6"
        stroke-linecap="round"
      />
      <circle cx="0" cy="0" r="2.2" fill="currentColor" />
    </g>

    <!-- 右下角倾斜小纸张：同样用外层 g 做错峰漂浮 -->
    <g class="illustration-float illustration-float-b">
      <g
        transform="translate(182, 102) rotate(8)"
        stroke="currentColor"
        stroke-width="2"
        stroke-linejoin="round"
      >
        <path
          d="M0 4C0 1.79086 1.79086 0 4 0H28L38 10V48C38 50.2091 36.2091 52 34 52H4C1.79086 52 0 50.2091 0 48V4Z"
          fill="var(--card)"
        />
        <path
          d="M28 0V7C28 8.65685 29.3431 10 31 10H38L28 0Z"
          fill="currentColor"
          fill-opacity="0.3"
          stroke-width="1.8"
        />
        <g stroke-opacity="0.5" stroke-linecap="round">
          <line x1="7" y1="18" x2="29" y2="18" />
          <line x1="7" y1="25" x2="31" y2="25" />
          <line x1="7" y1="32" x2="27" y2="32" />
          <line x1="7" y1="39" x2="22" y2="39" />
        </g>
      </g>
    </g>
  </svg>
</template>

<style scoped>
/*
 * 动效全部由 CSS keyframes 完成，不依赖 JS 或动画库。
 * - 根级零件用 view-box 坐标锁定旋转中心，避免以画布左上角为轴心；
 * - 带静态 transform 的零件外面包一层 g 承载动效，内层保留原定位；
 * - 指针用 fill-box 把各自包围盒原点换算到表盘中心。
 */
.illustration-refresh,
.illustration-doc,
.illustration-recycle,
.illustration-float-a,
.illustration-float-b {
  transform-box: view-box;
}

/* 文件夹前盖：绕左侧铰链 (76,72) 掀起，hover 时用弹性过渡 */
.illustration-lid {
  transform-box: view-box;
  transform-origin: 76px 72px;
  transition: transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}

/* 循环刷新箭头：明显旋转 + 轻微缩放脉冲 */
.illustration-refresh {
  transform-origin: 207px 31px;
  animation: illustration-spin 4.5s ease-in-out infinite;
}

/* 四角星：放大到 1.6 倍的爆发式闪耀，两颗错峰 1s */
.illustration-star {
  transform-box: fill-box;
  transform-origin: center;
  animation: illustration-twinkle 2s ease-in-out infinite;
}

.illustration-star-b {
  animation-delay: 1s;
}

/* 主文档：弹簧曲线弹出 + 轻微倾斜 */
.illustration-doc {
  transform-origin: 132px 60px;
  animation: illustration-doc-pop 3.2s cubic-bezier(0.34, 1.56, 0.64, 1) infinite;
}

/* 中央回收标志：放大 1.22 倍 + 旋转半圈脉冲 */
.illustration-recycle {
  transform-origin: 133px 113px;
  animation: illustration-recycle-pulse 3.2s ease-in-out infinite;
}

/* 小文件夹与纸张：位移 + 摆动的错峰漂浮 */
.illustration-float-a {
  transform-origin: 45px 38px;
  animation: illustration-float-left 3s ease-in-out infinite;
}

.illustration-float-b {
  transform-origin: 200px 128px;
  animation: illustration-float-right 3.4s ease-in-out 0.6s infinite;
}

/* 分针：缓慢滑行；包围盒 x 0..7、y -10..5，中心(0,0) 对应 0 10px */
.illustration-hand {
  transform-box: fill-box;
  transform-origin: 0 10px;
  animation: illustration-tick 18s linear infinite;
}

/* 秒针：steps() 逐格跳动；包围盒 x=0、y -13..2，原点 0 13px 即表盘中心 */
.illustration-second-hand {
  transform-box: fill-box;
  transform-origin: 0 13px;
  animation: illustration-second-tick 6s steps(12, end) infinite;
}

@keyframes illustration-spin {
  0% {
    transform: rotate(0deg) scale(1);
  }

  50% {
    transform: rotate(180deg) scale(1.18);
  }

  100% {
    transform: rotate(360deg) scale(1);
  }
}

@keyframes illustration-twinkle {
  0%,
  100% {
    transform: scale(0.75) rotate(0deg);
    opacity: 0.35;
  }

  50% {
    transform: scale(1.6) rotate(45deg);
    opacity: 1;
  }
}

@keyframes illustration-doc-pop {
  0%,
  20%,
  100% {
    transform: translateY(0) rotate(0deg);
  }

  45% {
    transform: translateY(-14px) rotate(-2.5deg);
  }

  60% {
    transform: translateY(-11px) rotate(1.5deg);
  }

  75% {
    transform: translateY(-13px) rotate(0deg);
  }
}

@keyframes illustration-recycle-pulse {
  0%,
  100% {
    transform: scale(1) rotate(0deg);
  }

  50% {
    transform: scale(1.22) rotate(180deg);
  }
}

@keyframes illustration-float-left {
  0%,
  100% {
    transform: translateY(0) rotate(0deg);
  }

  50% {
    transform: translateY(-10px) rotate(6deg);
  }
}

@keyframes illustration-float-right {
  0%,
  100% {
    transform: translateY(0) rotate(0deg);
  }

  50% {
    transform: translateY(-9px) rotate(-5deg);
  }
}

@keyframes illustration-tick {
  to {
    transform: rotate(360deg);
  }
}

@keyframes illustration-second-tick {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .illustration-refresh,
  .illustration-star,
  .illustration-doc,
  .illustration-recycle,
  .illustration-float-a,
  .illustration-float-b,
  .illustration-hand,
  .illustration-second-hand {
    animation: none;
  }
}
</style>

<!--
  hover 爆发态单独放在非 scoped 块：以根 svg 为触发源，
  scoped 编译器的 :global() 会丢掉后代选择器，无法正确命中插画零件。
  所有类名都带 illustration- 前缀，不会与其他组件冲突。
-->
<style>
/* 只有鼠标移到插画 SVG 上才触发，卡片其他区域不触发 */
.illustration-svg:hover .illustration-lid {
  transform: translateY(-9px) rotate(-11deg);
}

.illustration-svg:hover .illustration-doc {
  animation: illustration-doc-burst 1s cubic-bezier(0.34, 1.56, 0.64, 1) infinite;
}

.illustration-svg:hover .illustration-refresh {
  animation-duration: 1.2s;
}

.illustration-svg:hover .illustration-recycle {
  animation-duration: 1.3s;
}

.illustration-svg:hover .illustration-star {
  animation-duration: 0.9s;
}

.illustration-svg:hover .illustration-float-a,
.illustration-svg:hover .illustration-float-b {
  animation-duration: 1.6s;
}

@keyframes illustration-doc-burst {
  0%,
  100% {
    transform: translateY(0) rotate(0deg);
  }

  25% {
    transform: translateY(-26px) rotate(-6deg);
  }

  55% {
    transform: translateY(-18px) rotate(4deg);
  }

  75% {
    transform: translateY(-22px) rotate(-2deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .illustration-svg:hover .illustration-doc,
  .illustration-svg:hover .illustration-refresh,
  .illustration-svg:hover .illustration-recycle,
  .illustration-svg:hover .illustration-star,
  .illustration-svg:hover .illustration-float-a,
  .illustration-svg:hover .illustration-float-b {
    animation: none;
  }

  .illustration-svg:hover .illustration-lid {
    transform: none;
  }
}
</style>
