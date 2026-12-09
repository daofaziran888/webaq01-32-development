import type { EntryRow } from '@/data/types'

// 工作台的跨模块副作用：只有真正点动作时才按需加载，避免巡查列表首屏把全部领域逻辑带进来。
import { submitWaterWithAlertCheck } from '@/domain/water'
import { checkNoiseAndAlert } from '@/domain/noise'
import { checkAirAndAlert } from '@/domain/air'
import { createAuditForLabReport } from '@/domain/lab'
import { checkCalibrationAndAlert, updateDeviceOnCalibration } from '@/domain/calibration'
import { suggestCalibrationForSample } from '@/domain/transfer'
import { createHandoverTodoForOverdueDevice } from '@/domain/device'
import { createHandoverOnAlertConfirm } from '@/domain/alert'
import { createAuditOnMonthlyConfirm } from '@/domain/monthly'
import { generateHandoverPatrolReminder } from '@/domain/handover'
import { rejectAuditAndRevert } from '@/domain/audit'

export function applyCrossModuleSideEffect(moduleKey: string, action: string, row: EntryRow): string {
  const notes: string[] = []

  // 水质记录提交确认 → 触发超标报警检查
  if (moduleKey === 'water' && action === '提交确认') {
    const { alert } = submitWaterWithAlertCheck(row)
    if (alert) notes.push(`自动生成超标报警 #${alert.id}`)
  }

  // 噪声监测提交确认 → 触发噪声报警
  if (moduleKey === 'noise' && action === '提交确认') {
    const alert = checkNoiseAndAlert(row)
    if (alert) notes.push(`噪声超标，已生成报警 #${alert.id}`)
  }

  // 气体分析提交确认 → 触发空气质控报警
  if (moduleKey === 'air' && action === '提交确认') {
    const alert = checkAirAndAlert(row)
    if (alert) notes.push(`气体超标，已生成报警 #${alert.id}`)
  }

  // 标样核查完成 → 核查结果异常报警 + 设备状态更新
  if (moduleKey === 'calibration' && action === '完成核查') {
    const alert = checkCalibrationAndAlert(row)
    if (alert) notes.push(`核查异常，已生成报警 #${alert.id}`)
    const { message } = updateDeviceOnCalibration(row)
    notes.push(message)
  }

  // 分析报告生成 → 触发审核
  if (moduleKey === 'lab' && action === '生成报告') {
    const audit = createAuditForLabReport(row)
    if (audit) notes.push(`已生成审核任务 #${audit.id}`)
  }

  // 监测月报提交 → 触发审核
  if (moduleKey === 'monthly' && action === '提交月报') {
    const audit = createAuditOnMonthlyConfirm(row)
    if (audit) notes.push(`已生成审核任务 #${audit.id}`)
  }

  // 超标报警确认 → 生成班次交班
  if (moduleKey === 'alert' && action === '发出报警') {
    const todo = createHandoverOnAlertConfirm(row)
    if (todo) notes.push(`已生成交班待办 #${todo.id}`)
  }

  // 样品流转确认 → 生成标样核查建议
  if (moduleKey === 'transfer' && action === '提交确认') {
    const sampleCode = String(row['样品编号'] || '')
    const cal = suggestCalibrationForSample(sampleCode)
    if (cal) notes.push(`建议标样核查 #${cal.id}`)
  }

  // 设备确认 → 检测过期生成交班
  if (moduleKey === 'device' && action === '提交确认') {
    createHandoverTodoForOverdueDevice(row)
    const overdue = new Date(String(row['下次维护'] || '')).getTime() < Date.now()
    if (overdue) notes.push(`设备已过期，自动生成交班待办`)
  }

  // 审核不通过 → 撤回关联记录
  if (moduleKey === 'audit' && action === '提交审核') {
    const { revertCount } = rejectAuditAndRevert(row)
    if (revertCount > 0) notes.push(`审核不通过，已撤回 ${revertCount} 条关联记录`)
  }

  // 班次交班确认 → 生成巡检提醒
  if (moduleKey === 'handover' && action === '确认交班') {
    const { message } = generateHandoverPatrolReminder(row)
    notes.push(message)
  }

  return notes.join('；')
}
