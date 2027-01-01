<script setup lang="ts">
/**
 * 课题创建 / 编辑弹窗
 *
 * 表单状态与必填校验留在组件内部，页面只接收已校验的载荷并负责调用接口。
 * 编辑时 code / batchId 不可修改；若最新版本不是草稿，保存会创建新版本。
 */
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { listGraduationBatches } from '@/services/api/graduation-batches.api'
import { TOPIC_VERSION_STATUS_LABEL } from '@/services/api/topics.api'
import type { GraduationBatchItem } from '@/services/types/graduation-batch.type'
import type { CreateTopicInput, TopicDetail, UpdateTopicInput } from '@graduation/shared'
import { InfoIcon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { z } from 'zod'

/** 教师可申报课题的批次状态（与后端 OPEN_BATCH_STATUSES 保持一致） */
const OPEN_BATCH_STATUSES = new Set(['DRAFT', 'UPCOMING', 'ACTIVE'])

/** 空字符串转 undefined，避免给后端传入空的可选字段 */
function optionalText(value: string): string | undefined {
  return value.trim() ? value.trim() : undefined
}

const open = defineModel<boolean>('open', { required: true })

const props = defineProps<{
  submitting: boolean
  /** 传入表示编辑，null 表示新建 */
  topic: TopicDetail | null
}>()

const emit = defineEmits<{
  submit: [payload: CreateTopicInput | UpdateTopicInput]
}>()

interface TopicFormState {
  code: string
  batchId: string
  title: string
  abstract: string
  category: string
  researchDirection: string
  objectives: string
  requirements: string
  expectedResults: string
  changeNote: string
}

function emptyForm(): TopicFormState {
  return {
    code: '',
    batchId: '',
    title: '',
    abstract: '',
    category: '',
    researchDirection: '',
    objectives: '',
    requirements: '',
    expectedResults: '',
    changeNote: '',
  }
}

const form = ref<TopicFormState>(emptyForm())
const batchOptions = ref<GraduationBatchItem[]>([])
const batchesLoading = ref(false)

async function loadBatchOptions(): Promise<void> {
  batchesLoading.value = true

  try {
    const result = await listGraduationBatches({ page: 1, pageSize: 100 })
    batchOptions.value = result.list.filter((batch) => OPEN_BATCH_STATUSES.has(batch.status))
  } catch (error) {
    batchOptions.value = []
    toast.error(error instanceof Error ? error.message : '加载毕业批次列表失败')
  } finally {
    batchesLoading.value = false
  }
}

const isEdit = computed(() => props.topic !== null)

/** 最新版本：优先取 currentVersion 对应版本，退化时取版本号最大的一条 */
const latestVersion = computed(() => {
  const topic = props.topic

  if (!topic || topic.versions.length === 0) return null

  return (
    topic.versions.find((version) => version.version === topic.currentVersion) ??
    topic.versions.reduce((max, item) => (item.version > max.version ? item : max))
  )
})

/** 最新版本不是草稿时，编辑保存会创建新版本 */
const willCreateNewVersion = computed(
  () => isEdit.value && latestVersion.value !== null && latestVersion.value.status !== 'DRAFT',
)

const formSchema = z.object({
  code: z.string().trim().min(2, '课题编码至少 2 个字符').max(64, '课题编码最多 64 个字符'),
  batchId: z.string().trim().min(1, '请选择或填写所属批次'),
  title: z.string().trim().min(2, '课题名称至少 2 个字符').max(200, '课题名称最多 200 个字符'),
  abstract: z.string().trim().min(10, '课题简介至少 10 个字符'),
  category: z.string(),
  researchDirection: z.string(),
  objectives: z.string(),
  requirements: z.string(),
  expectedResults: z.string(),
  changeNote: z.string(),
})

function validate() {
  return formSchema.safeParse(form.value)
}

watch(
  [open, () => props.topic],
  ([value, topic]) => {
    if (!value) return

    if (!topic) {
      void loadBatchOptions()
    }

    const version = topic?.versions.find((item) => item.version === topic.currentVersion)
    const next = emptyForm()

    if (topic) {
      next.code = topic.code
      next.batchId = topic.batchId
    }

    if (version) {
      next.title = version.title
      next.abstract = version.abstract
      next.category = version.category ?? ''
      next.researchDirection = version.researchDirection ?? ''
      next.objectives = version.objectives ?? ''
      next.requirements = version.requirements ?? ''
      next.expectedResults = version.expectedResults ?? ''
    }

    form.value = next
  },
  { immediate: true },
)

function handleSubmit(): void {
  const parsed = validate()

  if (!parsed.success) {
    toast.error(parsed.error.issues[0]?.message ?? '请检查表单必填项')

    return
  }

  const data = parsed.data

  if (isEdit.value) {
    emit('submit', {
      title: data.title,
      abstract: data.abstract,
      category: optionalText(data.category),
      researchDirection: optionalText(data.researchDirection),
      objectives: optionalText(data.objectives),
      requirements: optionalText(data.requirements),
      expectedResults: optionalText(data.expectedResults),
      changeNote: optionalText(data.changeNote),
    } satisfies UpdateTopicInput)

    return
  }

  emit('submit', {
    code: data.code,
    batchId: data.batchId,
    title: data.title,
    abstract: data.abstract,
    category: optionalText(data.category),
    researchDirection: optionalText(data.researchDirection),
    objectives: optionalText(data.objectives),
    requirements: optionalText(data.requirements),
    expectedResults: optionalText(data.expectedResults),
    changeNote: optionalText(data.changeNote),
  } satisfies CreateTopicInput)
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{{ isEdit ? '编辑课题' : '新建课题' }}</DialogTitle>
        <DialogDescription>
          {{
            isEdit
              ? '修改后的内容将保存为课题的新版本。'
              : '创建后课题为草稿，可继续编辑并提交审核。'
          }}
        </DialogDescription>
      </DialogHeader>

      <Alert v-if="willCreateNewVersion && latestVersion" class="py-2">
        <InfoIcon class="size-4" />
        <AlertTitle>将创建新版本</AlertTitle>
        <AlertDescription>
          当前最新版本 V{{ latestVersion.version }} 状态为「{{
            TOPIC_VERSION_STATUS_LABEL[latestVersion.status]
          }}」，保存后会生成新的草稿版本，原版本快照保留。
        </AlertDescription>
      </Alert>

      <FieldGroup>
        <FieldGroup class="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel for="topic-code"
              >课题编码 <span class="text-destructive">*</span></FieldLabel
            >
            <Input
              id="topic-code"
              :model-value="form.code"
              :disabled="isEdit"
              placeholder="例如 TOPIC-001"
              @update:model-value="form.code = String($event)"
            />
          </Field>

          <Field>
            <FieldLabel for="topic-batch"
              >所属批次 <span class="text-destructive">*</span></FieldLabel
            >
            <Input
              v-if="isEdit"
              id="topic-batch"
              :model-value="topic?.batchName || form.batchId"
              disabled
            />
            <Select
              v-else
              :model-value="form.batchId"
              :disabled="batchesLoading || batchOptions.length === 0"
              @update:model-value="(val) => (form.batchId = val ? String(val) : '')"
            >
              <SelectTrigger id="topic-batch" class="w-full">
                <SelectValue
                  :placeholder="
                    batchesLoading
                      ? '正在加载批次…'
                      : batchOptions.length === 0
                        ? '暂无可申报的毕业批次'
                        : '请选择所属批次'
                  "
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="batch in batchOptions" :key="batch.id" :value="batch.id">
                  {{ batch.name }}（{{ batch.code }}）
                </SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </FieldGroup>

        <Field>
          <FieldLabel for="topic-title"
            >课题名称 <span class="text-destructive">*</span></FieldLabel
          >
          <Input
            id="topic-title"
            :model-value="form.title"
            placeholder="请输入课题名称"
            @update:model-value="form.title = String($event)"
          />
        </Field>

        <Field>
          <FieldLabel for="topic-abstract"
            >课题简介 <span class="text-destructive">*</span></FieldLabel
          >
          <Textarea
            id="topic-abstract"
            :model-value="form.abstract"
            class="min-h-24"
            placeholder="简要介绍课题背景与内容"
            @update:model-value="form.abstract = String($event)"
          />
        </Field>

        <FieldGroup class="grid gap-3 sm:grid-cols-2">
          <Field>
            <FieldLabel for="topic-category">课题类别</FieldLabel>
            <Input
              id="topic-category"
              :model-value="form.category"
              placeholder="例如 应用研究"
              @update:model-value="form.category = String($event)"
            />
          </Field>

          <Field>
            <FieldLabel for="topic-direction">研究方向</FieldLabel>
            <Input
              id="topic-direction"
              :model-value="form.researchDirection"
              placeholder="例如 人工智能"
              @update:model-value="form.researchDirection = String($event)"
            />
          </Field>
        </FieldGroup>

        <Field>
          <FieldLabel for="topic-objectives">研究目标</FieldLabel>
          <Textarea
            id="topic-objectives"
            :model-value="form.objectives"
            class="min-h-20"
            placeholder="期望达成的研究目标"
            @update:model-value="form.objectives = String($event)"
          />
        </Field>

        <Field>
          <FieldLabel for="topic-requirements">能力要求</FieldLabel>
          <Textarea
            id="topic-requirements"
            :model-value="form.requirements"
            class="min-h-20"
            placeholder="对学生知识、技能的要求"
            @update:model-value="form.requirements = String($event)"
          />
        </Field>

        <Field>
          <FieldLabel for="topic-results">预期成果</FieldLabel>
          <Textarea
            id="topic-results"
            :model-value="form.expectedResults"
            class="min-h-20"
            placeholder="预期交付的成果形式"
            @update:model-value="form.expectedResults = String($event)"
          />
        </Field>

        <Field>
          <FieldLabel for="topic-change-note">变更说明</FieldLabel>
          <Textarea
            id="topic-change-note"
            :model-value="form.changeNote"
            class="min-h-16"
            placeholder="本次修改的说明（可选）"
            @update:model-value="form.changeNote = String($event)"
          />
        </Field>
      </FieldGroup>

      <DialogFooter>
        <Button variant="outline" :disabled="submitting" @click="open = false">取消</Button>
        <Button :disabled="submitting" @click="handleSubmit">
          {{ isEdit ? '保存版本' : '创建课题' }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
