<script setup lang="ts">
import HighlightText from '@/components/highlight-text.vue'
import OrganizationActionsMenu from '@/components/organization/actions-menu.vue'
import OrganizationStatusBadge from '@/components/organization/status-badge.vue'
import OrganizationTypeBadge from '@/components/organization/type-badge.vue'
import OrganizationTypeIcon from '@/components/organization/type-icon.vue'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
import type { OrganizationFilteredNode } from '@/lib/organization-tree'
import { ChevronRightIcon } from '@lucide/vue'
import { computed } from 'vue'

import type { OrganizationTreeState } from './tree-state'

/**
 * 组织树递归节点
 *
 * 单行 + Collapsible 子树：展开/收起由 CollapsibleContent 的高度动画驱动，
 * 下方兄弟节点随文档流平滑移动。搜索/筛选时 forceExpand 强制展开。
 */
defineOptions({ name: 'OrganizationTreeNode' })

const props = defineProps<{
  item: OrganizationFilteredNode
  depth: number
  state: OrganizationTreeState
}>()

const node = computed(() => props.item.node)
const hasChildren = computed(() => props.item.children.length > 0)
const canCreateChild = computed(() => node.value.type !== 'CLASS')

const open = computed(() => props.state.forceExpand || !props.state.collapsedIds.has(node.value.id))

const nameClass = computed(() => {
  if (props.state.selectedId === node.value.id) return 'font-medium text-foreground'
  if (node.value.status === 'DISABLED') return 'text-muted-foreground'

  return props.item.matched ? 'text-foreground' : 'text-muted-foreground'
})
</script>

<template>
  <li>
    <Collapsible :open="open">
      <div
        class="group flex items-center border-l-2 pr-1 transition-colors"
        :class="
          state.selectedId === node.id
            ? 'border-l-primary bg-muted/70'
            : 'border-l-transparent hover:bg-muted/50'
        "
        :style="{ paddingLeft: `${8 + depth * 14}px` }"
      >
        <button
          v-if="hasChildren"
          type="button"
          class="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-default disabled:hover:bg-transparent"
          :aria-expanded="open"
          :aria-label="open ? '收起下级组织' : '展开下级组织'"
          :disabled="state.forceExpand"
          @click.stop="state.toggleExpand(node.id)"
        >
          <ChevronRightIcon
            class="size-3.5 transition-transform duration-200"
            :class="open ? 'rotate-90' : ''"
          />
        </button>
        <span v-else class="size-6 shrink-0" aria-hidden="true" />

        <button
          type="button"
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-2 pr-1 text-left"
          :aria-current="state.selectedId === node.id ? 'true' : undefined"
          @click="state.selectNode(node.id)"
        >
          <OrganizationTypeIcon :type="node.type" />

          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <HighlightText
                :text="node.name"
                :keyword="state.keyword"
                class="block truncate text-sm"
                :class="nameClass"
              />

              <OrganizationTypeBadge :type="node.type" compact />

              <!-- 班级年份只在已填写时显示，避免树行拥挤 -->
              <span
                v-if="node.type === 'CLASS' && node.gradeYear !== null"
                class="shrink-0 rounded border px-1 text-[10px] leading-4 text-muted-foreground tabular-nums"
                :title="`入学年份 ${node.gradeYear}`"
              >
                {{ node.gradeYear }}
              </span>

              <OrganizationStatusBadge
                v-if="node.status === 'DISABLED'"
                :status="node.status"
                compact
              />
            </div>

            <HighlightText
              :text="node.code"
              :keyword="state.keyword"
              class="block truncate font-mono text-[10px] text-muted-foreground"
            />
          </div>
        </button>

        <OrganizationActionsMenu
          :node="node"
          :can-create-child="canCreateChild"
          size="icon-xs"
          trigger-class="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          @view="state.viewNode(node)"
          @edit="state.editNode(node)"
          @create="state.createChild(node)"
          @toggle-status="state.toggleStatus(node)"
        />
      </div>

      <CollapsibleContent
        v-if="hasChildren"
        class="organization-tree-content"
        :class="state.forceExpand ? 'organization-tree-content-instant' : ''"
      >
        <ul>
          <OrganizationTreeNode
            v-for="child in item.children"
            :key="child.node.id"
            :item="child"
            :depth="depth + 1"
            :state="state"
          />
        </ul>
      </CollapsibleContent>
    </Collapsible>
  </li>
</template>
