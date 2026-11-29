<script setup lang="ts">
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ORGANIZATION_TYPE_LABEL } from '@/constants/rbac-labels'
import type { OrganizationFlatNode } from '@/lib/organization-tree'
import { firstIssueMessage, organizationCreateSchema } from '@/validators/rbac.schema'
import { ref, watch } from 'vue'
import { toast } from 'vue-sonner'

type CreatableType = 'DEPARTMENT' | 'MAJOR' | 'CLASS'

/**
 * 新建下级组织弹窗
 *
 * 类型由父节点决定，只读展示；表单校验在组件内完成，
 * 页面只接收已校验的载荷并调用接口。
 */
const open = defineModel<boolean>('open', { required: true })

const props = defineProps<{
  parent: OrganizationFlatNode | null
  type: CreatableType
  submitting: boolean
}>()

const emit = defineEmits<{
  submit: [
    payload: {
      name: string
      code: string
      type: CreatableType
      sortOrder: string
    },
  ]
}>()

const form = ref({ name: '', code: '', sortOrder: '' })

watch(open, (value) => {
  if (!value) return

  form.value = { name: '', code: '', sortOrder: '' }
})

function handleSubmit(): void {
  const parsed = organizationCreateSchema.safeParse({ ...form.value, type: props.type })

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  emit('submit', {
    name: parsed.data.name,
    code: parsed.data.code,
    type: parsed.data.type,
    sortOrder: parsed.data.sortOrder,
  })
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>新建下级组织</DialogTitle>
        <DialogDescription>
          上级节点：{{ parent?.name ?? '—' }}（{{
            parent ? ORGANIZATION_TYPE_LABEL[parent.type] : '—'
          }}）
        </DialogDescription>
      </DialogHeader>

      <FieldGroup class="gap-3">
        <Field>
          <FieldLabel for="new-org-name">名称</FieldLabel>
          <Input
            id="new-org-name"
            :model-value="form.name"
            placeholder="例如计算机科学与技术"
            @update:model-value="form.name = String($event)"
          />
        </Field>

        <Field>
          <FieldLabel for="new-org-code">编码</FieldLabel>
          <Input
            id="new-org-code"
            :model-value="form.code"
            placeholder="字母、数字、下划线或短横线"
            @update:model-value="form.code = String($event)"
          />
        </Field>

        <FieldGroup class="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel>类型</FieldLabel>
            <div
              class="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground"
            >
              {{ ORGANIZATION_TYPE_LABEL[type] }}
            </div>
          </Field>

          <Field>
            <FieldLabel for="new-org-sort">排序（可选）</FieldLabel>
            <Input
              id="new-org-sort"
              :model-value="form.sortOrder"
              inputmode="numeric"
              placeholder="0-9999"
              @update:model-value="form.sortOrder = String($event)"
            />
          </Field>
        </FieldGroup>

        <p class="text-[11px] text-muted-foreground">类型由上级节点自动决定，不可手动修改。</p>
      </FieldGroup>

      <DialogFooter>
        <Button variant="outline" :disabled="submitting" @click="open = false">取消</Button>
        <Button :disabled="submitting" @click="handleSubmit">创建</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
