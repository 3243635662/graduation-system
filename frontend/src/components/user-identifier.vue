<script setup lang="ts">
/**
 * 个人中心身份标识快捷展示
 *
 * 默认展示主号码（学号 → 教师号 → 工号 → 账号标识）。
 * 存在多个号码时，通过下拉切换当前展示的号码；复制按钮始终复制当前展示项。
 */
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { resolveUserIdentifiers, type UserIdentifier } from '@/utils/user-identifiers'
import type { AuthUser } from '@graduation/shared'
import { CheckIcon, ChevronDownIcon, CopyIcon } from '@lucide/vue'
import { computed, onUnmounted, shallowRef, watch } from 'vue'
import { toast } from 'vue-sonner'

const props = defineProps<{ user: AuthUser | null }>()

const identifiers = computed(() => resolveUserIdentifiers(props.user))
const activeKind = shallowRef<UserIdentifier['kind'] | null>(null)
const copiedKind = shallowRef<UserIdentifier['kind'] | null>(null)
let copyTimer: ReturnType<typeof setTimeout> | null = null

/** 当前展示项：用户切换过就用切换值，否则取解析结果里的主号码 */
const activeIdentifier = computed(
  () =>
    identifiers.value.find((item) => item.kind === activeKind.value) ??
    identifiers.value[0] ??
    null,
)

// 用户或角色变化导致号码列表改变时，清理已失效的选中项
watch(
  identifiers,
  (items) => {
    if (!items.some((item) => item.kind === activeKind.value)) {
      activeKind.value = items[0]?.kind ?? null
    }
  },
  { immediate: true },
)

const secondary = computed(() => {
  const user = props.user

  if (!user) return null
  if (user.studentNo) return user.className || '学生档案'

  const parts = [user.organizationName, user.title].filter(Boolean)

  if (parts.length > 0) return parts.join(' · ')

  const roles = user.roles?.map((role) => role.name).join(' · ')

  return roles || null
})

function isActive(identifier: UserIdentifier): boolean {
  return activeIdentifier.value?.kind === identifier.kind
}

function indicatorClass(identifier: UserIdentifier): string {
  return cn('h-4 w-0.5 shrink-0 rounded-full', isActive(identifier) && 'bg-primary')
}

function labelClass(identifier: UserIdentifier): string {
  return cn('text-xs', isActive(identifier) ? 'font-semibold text-primary' : 'font-medium')
}

function selectIdentifier(identifier: UserIdentifier): void {
  if (isActive(identifier)) return

  activeKind.value = identifier.kind
  toast.info(`已切换为${identifier.label}`)
}

async function copyActiveIdentifier(): Promise<void> {
  const identifier = activeIdentifier.value
  if (!identifier) return

  try {
    await navigator.clipboard.writeText(identifier.value)
    copiedKind.value = identifier.kind

    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      copiedKind.value = null
    }, 1800)

    toast.success(`${identifier.label}已复制：${identifier.value}`)
  } catch {
    toast.error('复制失败，请手动选择复制')
  }
}

onUnmounted(() => {
  if (copyTimer) clearTimeout(copyTimer)
})
</script>

<template>
  <div class="flex min-w-0 flex-col items-start gap-1 sm:items-end">
    <div class="flex min-w-0 flex-wrap items-center justify-start gap-1.5 sm:justify-end">
      <template v-if="activeIdentifier">
        <Badge
          as="div"
          variant="outline"
          class="max-w-full gap-1 overflow-visible bg-muted/30 py-0.5 pl-2 pr-0.5"
        >
          <span class="text-[11px] font-medium text-muted-foreground">
            {{ activeIdentifier.label }}
          </span>
          <span
            class="max-w-[150px] truncate font-mono text-xs font-semibold text-foreground"
            :title="activeIdentifier.value"
          >
            {{ activeIdentifier.displayValue }}
          </span>
          <Button
            variant="ghost"
            size="icon"
            class="size-5 cursor-pointer text-muted-foreground transition-transform hover:text-foreground active:scale-90"
            :aria-label="`复制${activeIdentifier.label}`"
            :title="`复制${activeIdentifier.label}`"
            @click="copyActiveIdentifier"
          >
            <CheckIcon v-if="copiedKind === activeIdentifier.kind" class="text-primary" />
            <CopyIcon v-else />
          </Button>
        </Badge>

        <DropdownMenu v-if="identifiers.length > 1">
          <DropdownMenuTrigger as-child>
            <Button
              variant="ghost"
              size="icon"
              class="size-6 cursor-pointer text-muted-foreground hover:text-foreground"
              aria-label="切换展示号码"
              title="切换展示号码"
            >
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>

          <DropdownMenuContent align="end" class="w-56">
            <DropdownMenuLabel>切换展示号码</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                v-for="item in identifiers"
                :key="item.kind"
                class="focus:bg-muted/70 focus:text-foreground data-[highlighted]:bg-muted/70 data-[highlighted]:text-foreground"
                @select="selectIdentifier(item)"
              >
                <span :class="indicatorClass(item)" aria-hidden="true" />
                <div class="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span :class="labelClass(item)">{{ item.label }}</span>
                  <span class="truncate font-mono text-[11px] text-muted-foreground">
                    {{ item.value }}
                  </span>
                </div>
                <Badge
                  v-if="isActive(item)"
                  variant="outline"
                  class="ml-2 shrink-0 border-primary/20 bg-primary/5 px-1.5 py-0 text-[10px] font-medium text-primary"
                >
                  当前
                </Badge>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>

      <span v-else class="text-xs text-muted-foreground">暂无可用标识</span>
    </div>

    <span
      v-if="secondary"
      class="max-w-[260px] truncate text-[10px] font-normal tracking-tight text-muted-foreground/80"
      :title="secondary"
    >
      {{ secondary }}
    </span>
  </div>
</template>
