<script setup lang="ts">
/**
 * 统一视觉的日期时间字段。
 *
 * 结构：shadcn Popover + Calendar（选日期）+ NativeSelect（选时分）。
 * 对外值与原生 datetime-local 保持一致：ISO 字符串或 null。
 */
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  calendarDateToIso,
  formatDateTimeField,
  isoToCalendarDate,
  padTimePart,
  splitIsoTime,
} from '@/lib/date-time'
import { cn } from '@/lib/utils'
import { CalendarDaysIcon } from '@lucide/vue'
import type { DateValue } from 'reka-ui'
import { computed, ref, watch } from 'vue'

const props = withDefaults(
  defineProps<{
    id?: string
    placeholder?: string
    disabled?: boolean
    class?: string
  }>(),
  {
    placeholder: '选择日期时间',
    disabled: false,
    class: '',
  },
)

const model = defineModel<string | null>({ default: null })

const open = ref(false)
const initialTime = splitIsoTime(model.value)
const hour = ref(initialTime.hour)
const minute = ref(initialTime.minute)

watch(model, (value) => {
  const time = splitIsoTime(value)

  hour.value = time.hour
  minute.value = time.minute
})

const display = computed(() => formatDateTimeField(model.value) || props.placeholder)
const selectedDate = computed(() => isoToCalendarDate(model.value))
const hours = Array.from({ length: 24 }, (_, index) => index)
const minutes = Array.from({ length: 60 }, (_, index) => index)

function onDateSelected(value: DateValue | undefined): void {
  if (!value) return

  const date = isoToCalendarDate(
    `${value.year}-${padTimePart(value.month)}-${padTimePart(value.day)}`,
  )

  if (date) model.value = calendarDateToIso(date, hour.value, minute.value)
}

function onHourChange(value: unknown): void {
  hour.value = Number(value)

  syncTime()
}

function onMinuteChange(value: unknown): void {
  minute.value = Number(value)

  syncTime()
}

/** 只改时间时保留已选日期；未选日期时先把时分存着，等选中日期再一起写入 */
function syncTime(): void {
  const date = isoToCalendarDate(model.value)

  if (date) model.value = calendarDateToIso(date, hour.value, minute.value)
}

function clear(): void {
  model.value = null
  hour.value = 0
  minute.value = 0
  open.value = false
}
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        :id="props.id"
        variant="outline"
        :disabled="props.disabled"
        :class="
          cn(
            'w-full justify-start gap-2 font-normal',
            !model && 'text-muted-foreground',
            props.class,
          )
        "
      >
        <CalendarDaysIcon data-icon="inline-start" />
        <span class="truncate">{{ display }}</span>
      </Button>
    </PopoverTrigger>

    <PopoverContent class="w-auto p-0" align="start">
      <div class="flex flex-col gap-3">
        <Calendar
          :model-value="selectedDate"
          locale="zh-CN"
          layout="month-and-year"
          @update:model-value="onDateSelected"
        />

        <div class="flex items-center gap-2 border-t px-3 py-2">
          <span class="text-xs text-muted-foreground">时间</span>
          <NativeSelect
            class="h-8 w-18 text-xs"
            :model-value="String(hour)"
            aria-label="小时"
            @change="(event: Event) => onHourChange((event.target as HTMLSelectElement).value)"
          >
            <NativeSelectOption v-for="value in hours" :key="value" :value="String(value)">
              {{ padTimePart(value) }}
            </NativeSelectOption>
          </NativeSelect>
          <span class="text-xs text-muted-foreground">:</span>
          <NativeSelect
            class="h-8 w-18 text-xs"
            :model-value="String(minute)"
            aria-label="分钟"
            @change="(event: Event) => onMinuteChange((event.target as HTMLSelectElement).value)"
          >
            <NativeSelectOption v-for="value in minutes" :key="value" :value="String(value)">
              {{ padTimePart(value) }}
            </NativeSelectOption>
          </NativeSelect>
          <span class="ml-auto font-mono text-xs text-muted-foreground">
            {{ padTimePart(hour) }}:{{ padTimePart(minute) }}
          </span>
        </div>

        <div class="flex items-center justify-between px-3 pb-2">
          <Button variant="ghost" size="sm" @click="clear">清除</Button>
          <Button size="sm" @click="open = false">完成</Button>
        </div>
      </div>
    </PopoverContent>
  </Popover>
</template>
