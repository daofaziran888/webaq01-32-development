import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

// 现场交接包：把本次巡查已测到的水质记录、还要复查/补测的范围装进一份可下载的材料，
// 接班者凭原巡查号就能回查原包与后来实际接办的范围。数据继续放在本机 localStorage，
// 与工作台其它模块共用一份存储，清掉 entries 时会一起回到初始状态。

const PACKAGE_COLLECTION = 'patrolHandoverPackages'

export const PACKAGE_STATUS = {
  pending: '待领取',
  claimed: '已签收',
  superseded: '已被更新',
  working: '办理中',
  done: '已完成',
} as const

export type ScopeItem = {
  点位: string
  状态: string
  水质记录编号: string[]
  记录ID: number[]
  迟到?: boolean
  迟到依据?: string
}

export type LateSupplement = {
  记录ID: number
  水质登记编号: string
  采样点位: string
  迟到依据: string
  已核对: boolean
}

export type HandoverPackage = {
  id: string
  交接包编号: string
  巡查号: string
  原巡查号: string
  路径记录ID: number
  起点编号: string
  终点编号: string
  路线: string
  版本: number
  状态: string
  生成时间: string
  签收人: string
  签收时间: string
  完成时间: string
  已测水质编号: string[]
  已测记录ID: number[]
  已测水质: Array<Record<string, unknown>>
  复查范围: string[]
  复查项: ScopeItem[]
  补录: LateSupplement[]
  迟到依据: string[]
  实际接办范围: ScopeItem[]
  已完成复查记录: Array<Record<string, unknown>>
  未完成范围: ScopeItem[]
  快照指纹: string
  关联交班待办: string
  被更新为: string
  pending: boolean
  abnormal: boolean
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function packageRows(): HandoverPackage[] {
  return clone(listRows(PACKAGE_COLLECTION) as unknown as HandoverPackage[])
}

function savePackageRows(rows: HandoverPackage[]): void {
  saveRows(PACKAGE_COLLECTION, rows as unknown as EntryRow[])
}

function text(value: unknown): string {
  return value === null || value === undefined ? '' : String(value).trim()
}

function csvCell(value: unknown): string {
  let content = value === null || value === undefined ? '' : String(value)
  if (/^[=+@-]/.test(content)) content = `'${content}`
  return `"${content.replace(/"/g, '""')}"`
}

function stamp(): string {
  return new Date().toISOString()
}

/** 本次巡查号：优先用路径记录的「巡查号」，其次登记编号、附注里的巡查号；都没有时用起终点拼出来。 */
export function patrolNumberOf(patrolRow: EntryRow): string {
  const declared = text(patrolRow['巡查号'])
  if (declared) return declared
  const registration = text(patrolRow['登记编号'])
  if (registration && !/^PATR-/.test(registration)) return registration
  const noteMatch = text(patrolRow['附注']).match(/巡查号[:：]\s*([A-Za-z]+[-_][0-9A-Za-z-]+)/)
  if (noteMatch) return noteMatch[1]
  const start = text(patrolRow['起点编号'])
  const end = text(patrolRow['终点编号'])
  if (!start) return end
  if (!end || start === end) return start
  return `${start}-${end}`
}

/** 路径经过的点位编号：B-51 至 B-53 会展开成 B-51、B-52、B-53。 */
export function expandPatrolCodes(patrolRow: EntryRow): string[] {
  const start = text(patrolRow['起点编号'])
  const end = text(patrolRow['终点编号'])
  if (!start && !end) return []
  if (!end || start === end) return [start]
  if (!start) return [end]

  const left = start.match(/^([A-Za-z]+)[-_]?(\d+)$/)
  const right = end.match(/^([A-Za-z]+)[-_]?(\d+)$/)
  if (left && right && left[1].toLowerCase() === right[1].toLowerCase()) {
    const prefix = left[1]
    const from = parseInt(left[2], 10)
    const to = parseInt(right[2], 10)
    const width = Math.max(left[2].length, right[2].length)
    const codes: string[] = []
    const step = from <= to ? 1 : -1
    for (let n = from; step > 0 ? n <= to : n >= to; n += step) {
      codes.push(`${prefix}-${String(n).padStart(width, '0')}`)
    }
    return codes
  }
  return [start, end]
}

function recordNumberOf(row: EntryRow): string {
  return text(row['登记编号']) || text(row['采样编号']) || `W-${row.id}`
}

/** 真正记过读数的记录才算已测；只填了点位、或明确写着「未测/待测/无」的空白记录不能算数。 */
function hasReading(row: EntryRow): boolean {
  const oxygen = text(row['溶解氧值'])
  const turbidity = text(row['浊度读数'])
  const unmeasured = /^(未测|待测|未采样|未检|无|暂无|n\/?a|—+|-+)$/i
  const measuredOxygen = oxygen !== '' && !unmeasured.test(oxygen)
  const measuredTurbidity = turbidity !== '' && !unmeasured.test(turbidity)
  return measuredOxygen || measuredTurbidity
}

function isActiveWaterRow(row: EntryRow): boolean {
  const status = text(row.status)
  return status !== '已撤回' && status !== '作废' && status !== '停用'
}

function waterRowsForCode(code: string): EntryRow[] {
  return listRows('water').filter((row) => isActiveWaterRow(row) && text(row['采样点位']).includes(code))
}

function measuredRowsForPatrol(patrolRow: EntryRow): EntryRow[] {
  const seen = new Set<number>()
  const result: EntryRow[] = []
  for (const code of expandPatrolCodes(patrolRow)) {
    for (const row of waterRowsForCode(code)) {
      if (!hasReading(row)) continue
      const id = Number(row.id) || 0
      if (seen.has(id)) continue
      seen.add(id)
      result.push(row)
    }
  }
  return result
}

function buildScope(patrolRow: EntryRow): ScopeItem[] {
  const measured = measuredRowsForPatrol(patrolRow)
  return expandPatrolCodes(patrolRow).map((code) => {
    const records = measured.filter((row) => text(row['采样点位']).includes(code))
    return {
      点位: code,
      状态: records.length ? '已测待复查' : '未测待补测',
      水质记录编号: records.map(recordNumberOf),
      记录ID: records.map((row) => Number(row.id) || 0),
    }
  })
}

function snapshotFingerprint(patrolRow: EntryRow): string {
  return measuredRowsForPatrol(patrolRow)
    .map((row) => `${Number(row.id) || 0}:${recordNumberOf(row)}`)
    .sort()
    .join('|')
}

function packagesForPatrol(patrolNo: string): HandoverPackage[] {
  return packageRows()
    .filter((pkg) => pkg.原巡查号 === patrolNo || pkg.巡查号 === patrolNo)
    .sort((a, b) => a.版本 - b.版本)
}

function latestPackageForPatrol(patrolNo: string): HandoverPackage | undefined {
  const packages = packagesForPatrol(patrolNo)
  return packages[packages.length - 1]
}

function nextVersion(patrolNo: string): number {
  const versions = packagesForPatrol(patrolNo).map((pkg) => Number(pkg.版本) || 0)
  return (versions.length ? Math.max(...versions) : 0) + 1
}

function packageIdFor(patrolNo: string, version: number): string {
  const safeNo = patrolNo.replace(/[^\w一-龥-]/g, '') || 'PATROL'
  return `HP-${safeNo}-V${version}`
}

function routeOf(patrolRow: EntryRow): string {
  return `${text(patrolRow['起点编号'])} 至 ${text(patrolRow['终点编号'])}`
}

function buildPackage(patrolRow: EntryRow, version: number, previous?: HandoverPackage): HandoverPackage {
  const patrolNo = patrolNumberOf(patrolRow)
  const measured = measuredRowsForPatrol(patrolRow)
  const scope = buildScope(patrolRow)

  // 上一版快照之后才到的实测记录，在新版里仍然标成「迟到补录」并留下依据，
  // 接班者拿到新版也知道这些是后补的、需要核对。
  const known = new Set(previous?.已测记录ID ?? [])
  const lateRecords = previous
    ? measured.filter((row) => !known.has(Number(row.id) || 0))
    : []
  const late: LateSupplement[] = lateRecords.map((row) => ({
    记录ID: Number(row.id) || 0,
    水质登记编号: recordNumberOf(row),
    采样点位: text(row['采样点位']),
    迟到依据: `水质记录#${Number(row.id) || 0}（${recordNumberOf(row)}，${text(row['采样点位'])}）晚于交接包 ${previous?.id} 的已测快照，属于迟到补录`,
    已核对: false,
  }))
  const mergedScope = mergeAcceptedScope(scope, late)
  const packageNo = packageIdFor(patrolNo, version)
  return {
    id: packageNo,
    交接包编号: packageNo,
    巡查号: patrolNo,
    原巡查号: patrolNo,
    路径记录ID: Number(patrolRow.id) || 0,
    起点编号: text(patrolRow['起点编号']),
    终点编号: text(patrolRow['终点编号']),
    路线: routeOf(patrolRow),
    版本: version,
    状态: PACKAGE_STATUS.pending,
    生成时间: stamp(),
    签收人: '',
    签收时间: '',
    完成时间: '',
    已测水质编号: measured.map(recordNumberOf),
    已测记录ID: measured.map((row) => Number(row.id) || 0),
    已测水质: measured.map((row) => ({
      记录ID: Number(row.id) || 0,
      水质登记编号: recordNumberOf(row),
      采样点位: text(row['采样点位']),
      溶解氧值: text(row['溶解氧值']),
      浊度读数: text(row['浊度读数']),
    })),
    复查范围: mergedScope.map((item) => item.点位),
    复查项: mergedScope,
    补录: late,
    迟到依据: late.map((item) => item.迟到依据),
    实际接办范围: [],
    已完成复查记录: [],
    未完成范围: [],
    快照指纹: snapshotFingerprint(patrolRow),
    关联交班待办: '',
    被更新为: '',
    pending: true,
    abnormal: false,
  }
}

/** 生成（或复用）一份现场交接包快照。同一份快照重复下载不会产生新版本。 */
export function createHandoverPackage(
  patrolRow: EntryRow,
  options: { forceNew?: boolean } = {},
): { package: HandoverPackage; created: boolean } {
  const patrolNo = patrolNumberOf(patrolRow)
  const fingerprint = snapshotFingerprint(patrolRow)
  const latest = latestPackageForPatrol(patrolNo)

  if (
    !options.forceNew &&
    latest &&
    latest.快照指纹 === fingerprint &&
    latest.状态 !== PACKAGE_STATUS.superseded
  ) {
    return { package: clone(latest), created: false }
  }

  const version = nextVersion(patrolNo)
  const built = buildPackage(patrolRow, version, latest && latest.快照指纹 !== fingerprint ? latest : undefined)
  const existing = packageRows().map((pkg) => {
    if (pkg.原巡查号 !== patrolNo) return pkg
    // 还没被接手、也没办完的旧包才被新版取代；已签收的旧包保留原记录。
    if (!pkg.签收时间 && pkg.状态 !== PACKAGE_STATUS.done) {
      return { ...pkg, 状态: PACKAGE_STATUS.superseded, 被更新为: built.id, pending: false }
    }
    return { ...pkg, 被更新为: built.id }
  })
  savePackageRows([...existing, built])
  return { package: clone(built), created: true }
}

function findPatrolRowByRef(ref: number | string): EntryRow | undefined {
  const patrolRows = listRows('patrol')
  if (typeof ref === 'number' && !isNaN(ref)) {
    const byId = patrolRows.find((row) => Number(row.id) === ref)
    if (byId) return byId
  }
  const raw = String(ref).trim()
  const byRowId = patrolRows.find((row) => String(row.id) === raw)
  if (byRowId) return byRowId
  return patrolRows.find(
    (row) => patrolNumberOf(row) === raw || text(row['登记编号']) === raw || text(row['巡查号']) === raw,
  )
}

/** 查原包与后来更新包；凭原巡查号即可回查。 */
export function findHandoverPackages(patrolRef: number | string): HandoverPackage[] {
  const patrolRow = findPatrolRowByRef(patrolRef)
  if (patrolRow) return packagesForPatrol(patrolNumberOf(patrolRow))
  return packageRows().filter((pkg) => pkg.id === String(patrolRef) || pkg.原巡查号 === String(patrolRef)).sort((a, b) => a.版本 - b.版本)
}

/** 实际接办范围：优先取已签收（含办理中/已完成）的最新一版。 */
export function getAcceptedScope(patrolRef: number | string): ScopeItem[] {
  const packages = findHandoverPackages(patrolRef)
  const claimed = packages.filter((pkg) => pkg.签收时间)
  const target = claimed.length ? claimed[claimed.length - 1] : packages[packages.length - 1]
  return clone(target?.实际接办范围 ?? [])
}

function lateSupplementsFor(patrolRow: EntryRow, pkg: HandoverPackage): LateSupplement[] {
  const known = new Set(pkg.已测记录ID)
  return measuredRowsForPatrol(patrolRow)
    .filter((row) => !known.has(Number(row.id) || 0))
    .map((row) => ({
      记录ID: Number(row.id) || 0,
      水质登记编号: recordNumberOf(row),
      采样点位: text(row['采样点位']),
      迟到依据: `水质记录#${Number(row.id) || 0}（${recordNumberOf(row)}，${text(row['采样点位'])}）不在交接包 ${pkg.id} 的已测快照内，属于迟到补录`,
      已核对: false,
    }))
}

function mergeAcceptedScope(scope: ScopeItem[], late: LateSupplement[]): ScopeItem[] {
  const merged = clone(scope)
  for (const supplement of late) {
    // 补录点位名称可能比路径点位更具体（B-53 涵洞 属于 B-53），取包含它的最长点位。
    const item = [...merged]
      .sort((a, b) => b.点位.length - a.点位.length)
      .find((entry) => supplement.采样点位.includes(entry.点位))
    if (item) {
      if (!item.水质记录编号.includes(supplement.水质登记编号)) {
        item.水质记录编号 = [...item.水质记录编号, supplement.水质登记编号]
        item.记录ID = [...item.记录ID, supplement.记录ID]
      }
      if (!item.迟到) {
        item.迟到 = true
        item.状态 = '已测待复查（含补录）'
        item.迟到依据 = supplement.迟到依据
      }
    } else {
      merged.push({
        点位: supplement.采样点位,
        状态: '已测待复查（含补录）',
        水质记录编号: [supplement.水质登记编号],
        记录ID: [supplement.记录ID],
        迟到: true,
        迟到依据: supplement.迟到依据,
      })
    }
  }
  return merged
}

function handoverText(pkg: HandoverPackage, accepted: ScopeItem[]): string {
  const measured = pkg.已测水质编号.join('、') || '无'
  const scope = accepted.map((item) => `${item.点位}（${item.状态}）`).join('、') || '无'
  const late = pkg.补录.length
    ? `；补录待核对：${pkg.补录.map((item) => `${item.水质登记编号}@${item.采样点位}`).join('、')}`
    : ''
  return `现场交接包 ${pkg.id}（巡查号 ${pkg.巡查号}，${pkg.路线}）已测水质：${measured}；复查范围：${scope}${late}；签收：${pkg.签收人 || '待签收'}`
}

function handoverNote(pkg: HandoverPackage): string {
  const parts = [
    `交接包:${pkg.id}`,
    `巡查号:${pkg.巡查号}`,
    `已测水质:${pkg.已测水质编号.join('、') || '无'}`,
    `复查范围:${pkg.复查范围.join('、') || '无'}`,
  ]
  if (pkg.补录.length) parts.push(`迟到依据:${pkg.补录.map((item) => item.迟到依据).join('；')}`)
  if (pkg.完成时间) {
    parts.push(`已完成复查:${pkg.已完成复查记录.map((item) => text(item['水质登记编号'])).join('、') || '无'}`)
  }
  return parts.join('；')
}

function handoverRowFor(pkg: HandoverPackage): EntryRow | undefined {
  return listRows('handover').find(
    (row) => text(row['附注']).includes(`交接包:${pkg.id}`) || text(row['交接包编号']) === pkg.id,
  )
}

function upsertHandoverTodo(pkg: HandoverPackage, accepted: ScopeItem[], operator: string): EntryRow {
  const rows = listRows('handover')
  const existing = handoverRowFor(pkg)
  const todoText = handoverText(pkg, accepted)
  const note = handoverNote(pkg)
  const common = {
    交接包编号: pkg.id,
    巡查号: pkg.巡查号,
    已测水质编号: pkg.已测水质编号.join('、'),
    复查范围: pkg.复查范围.join('、'),
    迟到依据: pkg.补录.map((item) => item.迟到依据).join('；'),
    签收状态: pkg.状态,
  }

  if (existing) {
    const terminal = text(existing.status) === '已确认' || text(existing.status) === '已撤回'
    const updated: EntryRow = {
      ...existing,
      ...common,
      接班人员: text(existing['接班人员']) || operator || '下一班次',
      待办事项: todoText,
      附注: note,
      // 已确认/已撤回的交班责任保持原状态，不因迟到补录被撤销；重复提交也不会再派一单。
      status: terminal ? text(existing.status) : text(existing.status) || '待确认',
      pending: terminal ? text(existing.status) !== '已确认' : true,
      abnormal: false,
    }
    saveRows('handover', rows.map((row) => (Number(row.id) === Number(existing.id) ? updated : row)))
    return updated
  }

  const patrolRow = listRows('patrol').find((row) => Number(row.id) === pkg.路径记录ID)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const todo: EntryRow = {
    id,
    status: '待确认',
    pending: true,
    abnormal: false,
    交班人员: text(patrolRow?.['负责人']) || '值班员',
    接班人员: operator || '下一班次',
    待办事项: todoText,
    登记编号: `HAND-${String(id).padStart(4, '0')}`,
    负责人: '值班员',
    生效版本: `v1.${id}`,
    附注: note,
    ...common,
  }
  saveRows('handover', [...rows, todo])
  return todo
}

function updatePatrolRow(pkg: HandoverPackage, statusText: string): void {
  const rows = listRows('patrol')
  const target = rows.find((row) => Number(row.id) === pkg.路径记录ID)
  if (!target) return
  const updated: EntryRow = {
    ...target,
    交接包编号: pkg.id,
    交接状态: statusText,
    复查范围: (pkg.实际接办范围.length ? pkg.实际接办范围 : pkg.复查项).map((item) => item.点位).join('、'),
    已测水质编号: pkg.已测水质编号.join('、'),
    签收时间: pkg.签收时间,
    签收人: pkg.签收人,
  }
  saveRows('patrol', rows.map((row) => (Number(row.id) === Number(target.id) ? updated : row)))
}

/** 下载前生成或复用交接包，返回可直接落盘的文件内容。 */
export function exportHandoverPackage(
  patrolRef: number | string,
): { filename: string; content: string; package: HandoverPackage } {
  const patrolRow = findPatrolRowByRef(patrolRef)
  if (!patrolRow) throw new Error(`没有找到巡查路径 ${patrolRef}`)
  const { package: pkg } = createHandoverPackage(patrolRow)

  const header = [
    '类型', '巡查号', '交接包编号', '版本', '起点编号', '终点编号',
    '点位/范围', '水质记录ID', '水质登记编号', '采样点位', '溶解氧值', '浊度读数',
    '复查状态', '生成时间', '签收状态', '迟到依据',
  ]
  const lines = [header.map(csvCell).join(',')]
  lines.push([
    '路线信息', pkg.巡查号, pkg.id, pkg.版本, pkg.起点编号, pkg.终点编号,
    pkg.路线, '', '', '', '', '', '', pkg.生成时间, pkg.状态, '',
  ].map(csvCell).join(','))

  for (const record of pkg.已测水质) {
    lines.push([
      '已测水质', pkg.巡查号, pkg.id, pkg.版本, pkg.起点编号, pkg.终点编号,
      text(record['采样点位']), record['记录ID'], record['水质登记编号'], record['采样点位'],
      record['溶解氧值'], record['浊度读数'], '已测待复查', pkg.生成时间, pkg.状态, '',
    ].map(csvCell).join(','))
  }

  for (const item of pkg.复查项) {
    const measured = item.水质记录编号.length > 0
    lines.push([
      '复查范围', pkg.巡查号, pkg.id, pkg.版本, pkg.起点编号, pkg.终点编号,
      item.点位, item.记录ID.join('、'), item.水质记录编号.join('、'), item.点位,
      '', '', measured ? '已测待复查' : '未测待补测', pkg.生成时间, pkg.状态, item.迟到依据 ?? '',
    ].map(csvCell).join(','))
  }

  const safeNo = pkg.巡查号.replace(/[^\w一-龥-]/g, '') || 'patrol'
  const filename = `patrol-handover-${safeNo}.csv`
  return { filename, content: '﻿' + lines.join('\n'), package: clone(pkg) }
}

/** 接班签收：同一份原包重复提交只生效一次，已办交班责任不撤销、不重复派发。 */
export function claimHandoverPackage(
  patrolRef: number | string,
  options: { operator?: string; packageId?: string } = {},
): {
  ok: boolean
  message: string
  alreadyClaimed: boolean
  needsUpdate: boolean
  package?: HandoverPackage
  acceptedScope: ScopeItem[]
  lateEvidence: string[]
  handover?: EntryRow
} {
  const packages = packageRows()
  const explicit = options.packageId
    ? packages.find((pkg) => pkg.id === options.packageId || pkg.交接包编号 === options.packageId)
    : packages.find((pkg) => pkg.id === String(patrolRef) || pkg.交接包编号 === String(patrolRef))
  const patrolRow = explicit
    ? listRows('patrol').find((row) => Number(row.id) === explicit.路径记录ID) ?? findPatrolRowByRef(patrolRef)
    : findPatrolRowByRef(patrolRef)
  const pkg = explicit ?? (patrolRow ? latestPackageForPatrol(patrolNumberOf(patrolRow)) : undefined)

  if (!pkg || !patrolRow) {
    return {
      ok: false,
      message: `没有找到可签收的现场交接包：${patrolRef}`,
      alreadyClaimed: false,
      needsUpdate: false,
      acceptedScope: [],
      lateEvidence: [],
    }
  }

  // 尚未领取的包：快照必须与当前实测一致。若已过时（B-53 迟到补录）要先领新版，
  // 不能拿旧快照接过手；旧包若已被标成「已被更新」，就按更新路径处理。
  if (!pkg.签收时间 && pkg.快照指纹 !== snapshotFingerprint(patrolRow)) {
    return {
      ok: false,
      message: `原交接包 ${pkg.id} 的已测水质已有补录，请先领取更新后的交接包`,
      alreadyClaimed: false,
      needsUpdate: true,
      package: clone(pkg),
      acceptedScope: clone(pkg.复查项),
      lateEvidence: lateSupplementsFor(patrolRow, pkg).map((item) => item.迟到依据),
    }
  }

  if (pkg.状态 === PACKAGE_STATUS.superseded && !pkg.签收时间) {
    const latest = latestPackageForPatrol(pkg.原巡查号)
    if (latest && latest.id !== pkg.id) {
      return {
        ok: false,
        message: `原交接包 ${pkg.id} 已被 ${latest.id} 取代，请先领取更新后的交接包`,
        alreadyClaimed: false,
        needsUpdate: true,
        package: clone(pkg),
        acceptedScope: clone(latest.实际接办范围),
        lateEvidence: clone(latest.迟到依据),
      }
    }
  }

  const late = lateSupplementsFor(patrolRow, pkg)
  const newlyLate = late.filter((item) => !pkg.补录.some((known) => known.记录ID === item.记录ID))
  const mergedLate = [...pkg.补录, ...newlyLate]
  // 接办范围始终以原包复查项为底，再叠加全部补录；这样重复提交或迟到时不会丢点位。
  const accepted = mergeAcceptedScope(pkg.复查项, mergedLate)

  if (pkg.签收时间) {
    // 重复提交同一原包：不重复落待办、不重复派发；只把新到的补录并进签收记录。
    if (newlyLate.length > 0) {
      const updatedPackage: HandoverPackage = {
        ...pkg,
        补录: mergedLate,
        迟到依据: mergedLate.map((item) => item.迟到依据),
        实际接办范围: accepted,
        已测水质编号: [...pkg.已测水质编号, ...newlyLate.map((item) => item.水质登记编号)],
      }
      savePackageRows(packageRows().map((row) => (row.id === pkg.id ? updatedPackage : row)))
      const handover = upsertHandoverTodo(updatedPackage, accepted, options.operator || pkg.签收人)
      updatePatrolRow(updatedPackage, '已签收（含补录待核对）')
      return {
        ok: true,
        message: `交接包 ${pkg.id} 已签收，新到补录 ${newlyLate.length} 条，已并入待办核对`,
        alreadyClaimed: true,
        needsUpdate: false,
        package: updatedPackage,
        acceptedScope: accepted,
        lateEvidence: mergedLate.map((item) => item.迟到依据),
        handover,
      }
    }
    return {
      ok: true,
      message: `交接包 ${pkg.id} 已签收，重复提交不再重复派发`,
      alreadyClaimed: true,
      needsUpdate: false,
      package: clone(pkg),
      acceptedScope: clone(pkg.实际接办范围.length ? pkg.实际接办范围 : accepted),
      lateEvidence: clone(pkg.迟到依据),
      handover: handoverRowFor(pkg),
    }
  }

  const claimed: HandoverPackage = {
    ...pkg,
    状态: PACKAGE_STATUS.claimed,
    签收人: options.operator || '接班人员',
    签收时间: stamp(),
    补录: mergedLate,
    迟到依据: mergedLate.map((item) => item.迟到依据),
    实际接办范围: accepted,
    已测水质编号: [...pkg.已测水质编号, ...newlyLate.map((item) => item.水质登记编号)],
    pending: true,
  }
  const handover = upsertHandoverTodo(claimed, accepted, options.operator || '接班人员')
  claimed.关联交班待办 = text(handover['登记编号']) || String(handover.id)

  savePackageRows(packageRows().map((row) => {
    if (row.id === pkg.id) return claimed
    // 原包已签收就不动；同一巡查号下更早、仍未领取的版本标成已有新包可用。
    if (row.原巡查号 === pkg.原巡查号 && row.id !== pkg.id && row.版本 < pkg.版本 && !row.签收时间) {
      return { ...row, 状态: PACKAGE_STATUS.superseded, 被更新为: pkg.id, pending: false }
    }
    return row
  }))
  updatePatrolRow(claimed, mergedLate.length ? '已签收（含补录待核对）' : '已签收')

  return {
    ok: true,
    message: mergedLate.length
      ? `交接包 ${pkg.id} 已签收；按原包范围继续接手，另有 ${mergedLate.length} 条迟到补录待核对`
      : `交接包 ${pkg.id} 已签收，已生成班次交班待办`,
    alreadyClaimed: false,
    needsUpdate: false,
    package: claimed,
    acceptedScope: accepted,
    lateEvidence: mergedLate.map((item) => item.迟到依据),
    handover: handoverRowFor(claimed) ?? handover,
  }
}

/** 领取更新后的交接包：生成新版并直接签收，旧包已办责任保持不动。 */
export function claimUpdatedHandoverPackage(
  patrolRef: number | string,
  options: { operator?: string } = {},
): ReturnType<typeof claimHandoverPackage> {
  const patrolRow = findPatrolRowByRef(patrolRef)
  if (!patrolRow) {
    return {
      ok: false,
      message: `没有找到巡查路径 ${patrolRef}`,
      alreadyClaimed: false,
      needsUpdate: false,
      acceptedScope: [],
      lateEvidence: [],
    }
  }
  const { package: pkg } = createHandoverPackage(patrolRow, { forceNew: true })
  return claimHandoverPackage(patrolRef, { ...options, packageId: pkg.id })
}

/** 完成复查：只把真正测过的记录写进已完成；没测过的点位留在未完成范围。 */
export function completeHandoverRecheck(
  patrolRef: number | string,
  options: { recordIds?: number[]; operator?: string; packageId?: string } = {},
): {
  ok: boolean
  message: string
  completed: Array<Record<string, unknown>>
  blocked: number[]
  pendingScope: ScopeItem[]
  package?: HandoverPackage
} {
  const packages = findHandoverPackages(patrolRef)
  const explicit = options.packageId
    ? packages.find((pkg) => pkg.id === options.packageId)
    : undefined
  const patrolRow = findPatrolRowByRef(patrolRef)
  const pkg = explicit ?? (patrolRow
    ? packages.filter((item) => item.签收时间).slice(-1)[0] ?? latestPackageForPatrol(patrolNumberOf(patrolRow))
    : undefined)

  if (!pkg || !patrolRow) {
    return {
      ok: false,
      message: `没有找到可办理的现场交接包：${patrolRef}`,
      completed: [],
      blocked: options.recordIds ?? [],
      pendingScope: [],
    }
  }
  if (!pkg.签收时间) {
    return {
      ok: false,
      message: `交接包 ${pkg.id} 尚未签收，不能进入已完成记录`,
      completed: [],
      blocked: options.recordIds ?? [],
      pendingScope: clone(pkg.复查项),
    }
  }

  // 办理时同样以原包复查项为底，旧包即便没存过接办范围也能重建。
  const accepted = mergeAcceptedScope(pkg.复查项, pkg.补录)
  const measuredNow = measuredRowsForPatrol(patrolRow)
  const acceptedIds = new Set(accepted.flatMap((item) => item.记录ID))
  const requested = options.recordIds && options.recordIds.length
    ? options.recordIds.map(Number)
    : [...acceptedIds]

  const completedRecords: Array<Record<string, unknown>> = []
  const blocked: number[] = []
  for (const id of requested) {
    const record = measuredNow.find((row) => Number(row.id) === id)
    // 不属于本包接办范围、或现在根本没有实测读数的记录，一律不能进入已完成。
    if (!record || !acceptedIds.has(id) || !hasReading(record)) {
      blocked.push(id)
      continue
    }
    completedRecords.push({
      记录ID: id,
      水质登记编号: recordNumberOf(record),
      采样点位: text(record['采样点位']),
      溶解氧值: text(record['溶解氧值']),
      浊度读数: text(record['浊度读数']),
    })
  }

  const mergedCompleted = [...pkg.已完成复查记录]
  for (const record of completedRecords) {
    if (!mergedCompleted.some((row) => Number(row['记录ID']) === Number(record['记录ID']))) {
      mergedCompleted.push(record)
    }
  }

  const pendingScope: ScopeItem[] = []
  for (const item of accepted) {
    const ids = item.记录ID.filter((id) => measuredNow.some((row) => Number(row.id) === id))
    const covered = ids.every((id) => mergedCompleted.some((row) => Number(row['记录ID']) === id))
    if (!ids.length) {
      pendingScope.push({ ...clone(item), 状态: '未测待补测', 记录ID: [], 水质记录编号: [] })
    } else if (!covered) {
      pendingScope.push({ ...clone(item), 状态: '已测待复查' })
    }
  }

  const settled = pendingScope.length === 0
  const updatedPkg: HandoverPackage = {
    ...pkg,
    已完成复查记录: mergedCompleted,
    未完成范围: pendingScope,
    状态: settled ? PACKAGE_STATUS.done : PACKAGE_STATUS.working,
    完成时间: settled ? stamp() : '',
    pending: !settled,
  }
  savePackageRows(packageRows().map((row) => (row.id === pkg.id ? updatedPkg : row)))
  const handover = upsertHandoverTodo(updatedPkg, accepted, options.operator || pkg.签收人)
  if (settled) {
    const rows = listRows('handover')
    const doneRow: EntryRow = { ...handover, status: '已确认', pending: false, 签收状态: '已完成' }
    saveRows('handover', rows.map((row) => (Number(row.id) === Number(handover.id) ? doneRow : row)))
  }
  updatePatrolRow(updatedPkg, settled ? '复查完成' : '复查中（未测项待补测）')

  return {
    ok: true,
    message: settled
      ? `已完成 ${mergedCompleted.length} 条实测水质复查，全部范围办结`
      : `已复查 ${mergedCompleted.length} 条实测水质；仍有 ${pendingScope.length} 项未测范围待补测，未写入已完成`,
    completed: mergedCompleted,
    blocked,
    pendingScope,
    package: clone(updatedPkg),
  }
}

/** 供「继续办理」面板读取：现有包、最近状态、补录与接办范围。 */
export function handoverOverview(patrolRef: number | string): {
  patrolNo: string
  latest?: HandoverPackage
  packages: HandoverPackage[]
  acceptedScope: ScopeItem[]
  lateEvidence: string[]
  pendingScope: ScopeItem[]
  completed: Array<Record<string, unknown>>
} {
  const patrolRow = findPatrolRowByRef(patrolRef)
  const patrolNo = patrolRow ? patrolNumberOf(patrolRow) : String(patrolRef)
  const packages = findHandoverPackages(patrolRef)
  const latest = packages[packages.length - 1]
  return {
    patrolNo,
    latest,
    packages,
    acceptedScope: latest?.实际接办范围.length ? clone(latest.实际接办范围) : clone(latest?.复查项 ?? []),
    lateEvidence: clone(latest?.迟到依据 ?? []),
    pendingScope: clone(latest?.未完成范围 ?? latest?.复查项 ?? []),
    completed: clone(latest?.已完成复查记录 ?? []),
  }
}
