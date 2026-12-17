<script setup lang="ts">
import { BasicPage } from '@/components/global-layout'
import InkTypingText from '@/components/ink-typing-text.vue'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * 规划中页面骨架
 * 仅负责说明页面定位与规划能力，明确标注「尚未开放」，不包含任何业务逻辑与交互。
 * 展示的角色仅用于规划说明，不构成实际权限控制；真实授权以后端为准。
 * 后续迭代时，用真实业务组件替换下方的「业务内容区域」即可。
 */
defineProps<{
  /** 页面标题，与菜单标题保持一致 */
  title: string
  /** 页面定位说明 */
  description: string
  /** 本页规划中的核心功能点 */
  features: string[]
  /** 规划访问角色（仅作说明，不构成权限控制；最终以 RoleMenu / 后端鉴权为准） */
  roles?: string[]
}>()
</script>

<template>
  <BasicPage :title="title" :description="description">
    <div class="space-y-4">
      <Card class="border-dashed">
        <CardHeader>
          <CardTitle class="flex flex-wrap items-center gap-2 text-base">
            <InkTypingText :text="title" />
            <Badge variant="secondary">规划中 · 尚未开放</Badge>
          </CardTitle>
          <CardDescription class="prose-protect">
            <InkTypingText :text="description" as="span" />
          </CardDescription>
        </CardHeader>

        <CardContent class="space-y-4">
          <div v-if="roles?.length" class="flex flex-wrap items-center gap-2">
            <span class="text-sm text-muted-foreground">规划角色（非权限控制）：</span>
            <Badge v-for="role in roles" :key="role" variant="outline">{{ role }}</Badge>
          </div>

          <div class="space-y-2">
            <p class="text-sm font-medium">规划功能</p>
            <ul class="stagger-children grid gap-2 sm:grid-cols-2">
              <li
                v-for="feature in features"
                :key="feature"
                class="flex items-start gap-2 text-sm text-muted-foreground"
              >
                <span class="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
                <span class="prose-protect">{{ feature }}</span>
              </li>
            </ul>
          </div>
        </CardContent>
      </Card>

      <div
        class="flex min-h-64 flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-muted/30 p-10 text-center"
      >
        <p class="text-sm font-medium">业务内容区域</p>
        <p class="text-xs text-muted-foreground">
          此处将承载 {{ title }} 的列表、表单与统计视图，当前版本尚未开放，仅作占位说明。
        </p>
      </div>
    </div>
  </BasicPage>
</template>
