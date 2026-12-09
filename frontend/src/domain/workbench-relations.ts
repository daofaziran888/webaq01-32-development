import type { EntryRow } from '@/data/types'

// 工作台「展开关联数据」面板的数据装配：只在展开时按需加载。
import {
  getWaterRecordsForStation,
  getAirRecordsForStation,
  getNoiseRecordsForStation,
  getPatrolPathsForStation,
  getAlertSummaryForStation,
  getDevicesForStation,
} from '@/domain/station'
import { sectionMonitoringSnapshot } from '@/domain/flow'
import { buildSampleTrace } from '@/domain/transfer'
import { handoverSummaryForPerson } from '@/domain/handover'
import { expandPatrolCodes } from '@/domain/patrol-handover'

export type CrossModuleView = {
  moduleKey: string
  label: string
  columns: string[]
  rows: EntryRow[]
}

function hasReading(row: EntryRow): boolean {
  const oxygen = String(row['溶解氧值'] ?? '').trim()
  const turbidity = String(row['浊度读数'] ?? '').trim()
  return oxygen !== '' || turbidity !== ''
}

export function buildCrossModules(
  moduleKey: string,
  rows: EntryRow[],
  data: Record<string, EntryRow[]>,
): CrossModuleView[] {
  const views: CrossModuleView[] = []

  if (moduleKey === 'station') {
    // 选取第一条已确认站点
    const confirmedStation = rows.find((r) => r.status === '已确认')
    if (confirmedStation) {
      const code = String(confirmedStation['站点编号'] || '')
      views.push(
        {
          moduleKey: 'water',
          label: '关联水质记录',
          columns: ['采样点位', '溶解氧值', '浊度读数', 'status'],
          rows: getWaterRecordsForStation(code),
        },
        {
          moduleKey: 'air',
          label: '关联气体分析',
          columns: ['监测点位', '二氧化硫', '氮氧化物', 'status'],
          rows: getAirRecordsForStation(code),
        },
        {
          moduleKey: 'noise',
          label: '关联噪声监测',
          columns: ['监测点位', '分贝读数', '监测时段', 'status'],
          rows: getNoiseRecordsForStation(code),
        },
        {
          moduleKey: 'patrol',
          label: '关联巡查路径',
          columns: ['起点编号', '终点编号', '路径长度', 'status'],
          rows: getPatrolPathsForStation(code),
        },
        {
          moduleKey: 'device',
          label: '关联监测设备',
          columns: ['设备编号', '校准日期', '下次维护', 'status'],
          rows: getDevicesForStation(code),
        },
      )
      const alertSummary = getAlertSummaryForStation(code)
      if (alertSummary.total > 0) {
        views.push({
          moduleKey: 'alert',
          label: `超标报警汇总 (共${alertSummary.total}条)`,
          columns: [],
          rows: [],
        })
      }
    }
  } else if (moduleKey === 'patrol') {
    const confirmedPatrol = rows.find((r) => r.status === '已确认') ?? rows[rows.length - 1]
    if (confirmedPatrol) {
      // 起终点之间的中间点位也要算进覆盖范围（B-51 至 B-53 包含 B-52）。
      const codes = expandPatrolCodes(confirmedPatrol)
      const covered = (data['water'] || []).filter((r) =>
        codes.some((code) => String(r['采样点位'] || '').includes(code)),
      )
      views.push({
        moduleKey: 'water',
        label: `路径覆盖水质记录（${codes.join('、')}，已测 ${covered.filter(hasReading).length} 条）`,
        columns: ['采样点位', '溶解氧值', '浊度读数', 'status'],
        rows: covered,
      })
    }
  } else if (moduleKey === 'flow') {
    const confirmedFlow = rows.find((r) => r.status === '已确认')
    if (confirmedFlow) {
      const section = String(confirmedFlow['断面编号'] || '')
      sectionMonitoringSnapshot(section)
      views.push({
        moduleKey: 'summary',
        label: `断面 ${section} 综合监测`,
        columns: [],
        rows: [],
      })
    }
  } else if (moduleKey === 'transfer') {
    const confirmedTransfer = rows.find((r) => r.status === '已确认')
    if (confirmedTransfer) {
      const sampleCode = String(confirmedTransfer['样品编号'] || '')
      const trace = buildSampleTrace(sampleCode)
      views.push({
        moduleKey: 'trace',
        label: `样品 ${sampleCode} 追溯链路 (${trace.totalTransferSteps}步流转)`,
        columns: [],
        rows: [],
      })
    }
  } else if (moduleKey === 'handover') {
    const handover = rows[rows.length - 1]
    if (handover) {
      const person = String(handover['交班人员'] || '')
      const summary = handoverSummaryForPerson(person)
      views.push({
        moduleKey: 'summary',
        label: `交班汇总：待处理 ${summary.totalPendingItems} 项`,
        columns: [],
        rows: [],
      })
    }
  }

  return views
}
