import { parseDate } from '@internationalized/date'
import dayjs from 'dayjs'
import { describe, expect, it } from 'vitest'

import {
  calendarDateToIso,
  formatDateTimeField,
  isoToCalendarDate,
  padTimePart,
  splitIsoTime,
} from '../date-time'

describe('date-time 转换工具', () => {
  it('空值转换为 undefined / 零时', () => {
    expect(isoToCalendarDate(null)).toBeUndefined()
    expect(isoToCalendarDate('not-a-date')).toBeUndefined()
    expect(splitIsoTime(null)).toEqual({ hour: 0, minute: 0 })
    expect(formatDateTimeField(null)).toBe('')
  })

  it('ISO 转换CalendarDate并保留本地年月日', () => {
    const iso = new Date(2027, 2, 14, 9, 35).toISOString()
    const date = isoToCalendarDate(iso)

    expect(date?.year).toBe(2027)
    expect(date?.month).toBe(3)
    expect(date?.day).toBe(14)
    expect(splitIsoTime(iso)).toEqual({ hour: 9, minute: 35 })
  })

  it('CalendarDate + 时分组成 ISO，本地时间不变', () => {
    const iso = calendarDateToIso(parseDate('2027-03-14'), 18, 5)

    expect(dayjs(iso).format('YYYY-MM-DD HH:mm')).toBe('2027-03-14 18:05')
    expect(formatDateTimeField(iso)).toBe('2027-03-14 18:05')
  })

  it('时分补零', () => {
    expect(padTimePart(3)).toBe('03')
    expect(padTimePart(12)).toBe('12')
  })
})
