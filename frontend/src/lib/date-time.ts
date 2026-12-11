import { parseDate, type CalendarDate } from '@internationalized/date'
import dayjs from 'dayjs'
import { toDate } from 'reka-ui/date'

/**
 * 日期时间字段的转换工具。
 *
 * 对外统一使用 ISO 字符串；Calendar 使用 @internationalized/date 的 CalendarDate。
 * 所有「年月日 + 时分」都按浏览器本地时区解释，再转成 ISO 存储。
 */

export function isoToCalendarDate(iso: string | null | undefined): CalendarDate | undefined {
  if (!iso) return undefined

  const date = dayjs(iso)

  return date.isValid() ? parseDate(date.format('YYYY-MM-DD')) : undefined
}

export function splitIsoTime(iso: string | null | undefined): { hour: number; minute: number } {
  if (!iso) return { hour: 0, minute: 0 }

  const date = dayjs(iso)

  return date.isValid() ? { hour: date.hour(), minute: date.minute() } : { hour: 0, minute: 0 }
}

export function calendarDateToIso(date: CalendarDate, hour: number, minute: number): string {
  const local = toDate(date)

  local.setHours(hour, minute, 0, 0)

  return local.toISOString()
}

export function formatDateTimeField(iso: string | null | undefined): string {
  if (!iso) return ''

  const date = dayjs(iso)

  return date.isValid() ? date.format('YYYY-MM-DD HH:mm') : ''
}

export function padTimePart(value: number): string {
  return String(value).padStart(2, '0')
}
