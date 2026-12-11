<script setup lang="ts">
/**
 * 新建毕业批次弹窗。
 *
 * 表单状态与校验留在组件内部；页面只接收已校验的载荷并负责调用接口。
 */
import DateTimeField from '@/components/date-time-field.vue'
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
import type { CreateGraduationBatchInput } from '@/services/types/graduation-batch.type'
import { firstIssueMessage } from '@/validators/rbac.schema'
import { ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { z } from 'zod'

const open = defineModel<boolean>('open', { required: true })

const props = defineProps<{
  submitting: boolean
}>()

const emit = defineEmits<{
  submit: [payload: CreateGraduationBatchInput]
}>()

const batchCreateSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2, '批次编码至少 2 个字符')
      .max(64, '批次编码最多 64 个字符')
      .regex(/^[A-Za-z0-9_-]+$/, '批次编码只允许字母、数字、下划线与中划线'),
    name: z.string().trim().min(2, '批次名称至少 2 个字符').max(100, '批次名称最多 100 个字符'),
    academicYear: z
      .string()
      .trim()
      .regex(/^\d{4}$/, '学年应为 4 位数字')
      .refine((value) => Number(value) >= 2000 && Number(value) <= 2100, {
        message: '学年应为 2000-2100 之间的整数',
      }),
    startAt: z.iso.datetime().nullable(),
    endAt: z.iso.datetime().nullable(),
  })
  .refine(
    (value) =>
      !value.startAt || !value.endAt || Date.parse(value.endAt) >= Date.parse(value.startAt),
    { message: '结束时间不能早于开始时间', path: ['endAt'] },
  )

const form = ref<{
  code: string
  name: string
  academicYear: string
  startAt: string | null
  endAt: string | null
}>({ code: '', name: '', academicYear: '', startAt: null, endAt: null })

watch(open, (value) => {
  if (!value) return

  form.value = { code: '', name: '', academicYear: '', startAt: null, endAt: null }
})

function handleSubmit(): void {
  const parsed = batchCreateSchema.safeParse(form.value)

  if (!parsed.success) {
    toast.error(firstIssueMessage(parsed.error))

    return
  }

  emit('submit', {
    code: parsed.data.code,
    name: parsed.data.name,
    academicYear: Number(parsed.data.academicYear),
    startAt: parsed.data.startAt,
    endAt: parsed.data.endAt,
  })
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>新建毕业批次</DialogTitle>
        <DialogDescription>
          批次创建后为「草稿」状态，可通过状态流转逐步推进到「已归档」。
        </DialogDescription>
      </DialogHeader>

      <FieldGroup>
        <Field>
          <FieldLabel for="batch-code">批次编码</FieldLabel>
          <Input
            id="batch-code"
            :model-value="form.code"
            placeholder="例如 2027-SPRING"
            @update:model-value="form.code = String($event)"
          />
        </Field>

        <Field>
          <FieldLabel for="batch-name">批次名称</FieldLabel>
          <Input
            id="batch-name"
            :model-value="form.name"
            placeholder="例如 2027 届秋季毕业设计"
            @update:model-value="form.name = String($event)"
          />
        </Field>

        <Field>
          <FieldLabel for="batch-year">学年</FieldLabel>
          <Input
            id="batch-year"
            :model-value="form.academicYear"
            placeholder="例如 2027"
            inputmode="numeric"
            @update:model-value="form.academicYear = String($event)"
          />
        </Field>

        <FieldGroup class="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel for="batch-start">开始时间（可选）</FieldLabel>
            <DateTimeField
              id="batch-start"
              v-model="form.startAt"
              placeholder="选择开始时间（可选）"
            />
          </Field>

          <Field>
            <FieldLabel for="batch-end">结束时间（可选）</FieldLabel>
            <DateTimeField id="batch-end" v-model="form.endAt" placeholder="选择结束时间（可选）" />
          </Field>
        </FieldGroup>
      </FieldGroup>

      <DialogFooter>
        <Button variant="outline" :disabled="props.submitting" @click="open = false">取消</Button>
        <Button :disabled="props.submitting" @click="handleSubmit">创建</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
