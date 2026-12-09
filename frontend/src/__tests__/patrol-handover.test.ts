/**
 * 现场交接包：下载、签收、迟到补录、重复提交与复查完成的关键链路。
 * 工作台数据放在 localStorage 里；每个用例前把 patrol / water / handover /
 * patrolHandoverPackages 重置成一组可读的 B-51 至 B-53 场景。
 */
import { beforeEach, describe, expect, it } from 'vitest'

import { allRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  claimHandoverPackage,
  claimUpdatedHandoverPackage,
  completeHandoverRecheck,
  createHandoverPackage,
  expandPatrolCodes,
  exportHandoverPackage,
  findHandoverPackages,
  getAcceptedScope,
  handoverOverview,
  patrolNumberOf,
} from '@/domain/patrol-handover'

function waterRow(id: number, point: string, oxygen: string, turbidity: string, status = '待确认'): EntryRow {
  return {
    id,
    status,
    pending: true,
    abnormal: false,
    采样点位: point,
    溶解氧值: oxygen,
    浊度读数: turbidity,
    登记编号: `WATE-${String(id).padStart(4, '0')}`,
    负责人: '水质员',
    生效版本: `v1.${id}`,
    附注: '',
  }
}

function patrolRow(): EntryRow {
  return {
    id: 1,
    status: '已确认',
    pending: false,
    abnormal: false,
    起点编号: 'B-51',
    终点编号: 'B-53',
    路径长度: '3.2',
    登记编号: 'B-51-B-53',
    负责人: '巡查员',
    生效版本: 'v1',
    附注: '',
  }
}

function seedPatrolScene(): void {
  saveRows('patrol', [patrolRow()])
  saveRows('water', [waterRow(1, 'B-51 排口', '7.1', '4.2')])
  saveRows('handover', [])
  saveRows('patrolHandoverPackages', [])
}

function addLateRecord(point: string, id: number, status = '待确认'): EntryRow {
  const row = waterRow(id, point, '6.4', '5.1', status)
  saveRows('water', [...allRows()['water'], row])
  return row
}

describe('patrol 现场交接包', () => {
  beforeEach(() => {
    seedPatrolScene()
  })

  it('B-51 至 B-53 展开成三个点位并带出本次巡查号', () => {
    const row = allRows()['patrol'][0]
    expect(expandPatrolCodes(row)).toEqual(['B-51', 'B-52', 'B-53'])
    expect(patrolNumberOf(row)).toBe('B-51-B-53')
  })

  it('下载文件带巡查号、已测水质的实际编号与还要复查的范围', () => {
    const { filename, content, package: pkg } = exportHandoverPackage('B-51-B-53')

    expect(filename).toContain('patrol-handover')
    expect(pkg.巡查号).toBe('B-51-B-53')
    expect(pkg.已测水质编号).toEqual(['WATE-0001'])
    expect(pkg.复查范围).toEqual(['B-51', 'B-52', 'B-53'])

    expect(content).toContain('B-51-B-53')
    expect(content).toContain('WATE-0001')
    // 未测点位要标注出来，不能混进已测/已完成。
    expect(content).toContain('未测待补测')
    expect(content).toContain('B-52')
    expect(content).toContain('B-53')
  })

  it('尚未测过（只填点位）的记录不能进入已测与完成', () => {
    saveRows('water', [waterRow(1, 'B-51 排口', '', ''), waterRow(2, 'B-53 涵洞', '未测', '')])
    const { package: pkg } = exportHandoverPackage('B-51-B-53')
    expect(pkg.已测水质编号).toEqual([])
    expect(pkg.复查项.every((item) => item.状态 === '未测待补测')).toBe(true)

    claimHandoverPackage('B-51-B-53', { operator: '接班人' })
    const done = completeHandoverRecheck('B-51-B-53', { recordIds: [1, 2] })
    expect(done.completed).toEqual([])
    expect(done.blocked.sort()).toEqual([1, 2])
    expect(done.package?.状态).toBe('办理中')
    expect(done.pendingScope.map((item) => item.点位)).toEqual(['B-51', 'B-52', 'B-53'])
  })

  it('正常一条水质：签收后待办与交班台账、巡查清单同步更新', () => {
    exportHandoverPackage('B-51-B-53')
    const claim = claimHandoverPackage('B-51-B-53', { operator: '接班甲' })

    expect(claim.ok).toBe(true)
    expect(claim.alreadyClaimed).toBe(false)
    expect(claim.acceptedScope.map((item) => item.点位)).toEqual(['B-51', 'B-52', 'B-53'])

    const handoverRows = allRows()['handover']
    expect(handoverRows).toHaveLength(1)
    expect(handoverRows[0]['待办事项']).toContain('WATE-0001')
    expect(handoverRows[0]['待办事项']).toContain('B-52')
    expect(handoverRows[0]['接班人员']).toBe('接班甲')

    const patrol = allRows()['patrol'][0]
    expect(patrol['交接包编号']).toBe(claim.package?.id)
    expect(patrol['交接状态']).toContain('已签收')
    expect(patrol['已测水质编号']).toBe('WATE-0001')
  })

  it('原包已签收后 B-53 迟到：按原包接手并知道还有一份补录要核对', () => {
    exportHandoverPackage('B-51-B-53')
    const first = claimHandoverPackage('B-51-B-53', { operator: '接班甲' })
    expect(first.ok).toBe(true)
    const originalId = first.package?.id
    const originalTodoId = first.handover?.id

    addLateRecord('B-53 涵洞', 9)
    const again = claimHandoverPackage('B-51-B-53', { operator: '接班甲' })

    expect(again.ok).toBe(true)
    expect(again.alreadyClaimed).toBe(true)
    // 继续按原包的范围接手，原包不变。
    expect(again.package?.id).toBe(originalId)
    expect(again.acceptedScope.map((item) => item.点位)).toEqual(['B-51', 'B-52', 'B-53'])
    const b53 = again.acceptedScope.find((item) => item.点位 === 'B-53')
    expect(b53?.迟到).toBe(true)
    expect(b53?.水质记录编号).toContain('WATE-0009')
    expect(again.lateEvidence.join('')).toContain('迟到补录')
    expect(again.lateEvidence.join('')).toContain('WATE-0009')

    // 同一原包不重复派发：待办还是原那条，数量不变，签收人不变。
    expect(allRows()['handover']).toHaveLength(1)
    expect(allRows()['handover'][0].id).toBe(originalTodoId)
    expect(allRows()['handover'][0]['接班人员']).toBe('接班甲')

    // 迟到补录可以按实际接办范围进入复查完成。
    const done = completeHandoverRecheck('B-51-B-53')
    expect(done.completed.map((row) => row['水质登记编号']).sort()).toEqual(['WATE-0001', 'WATE-0009'])
    expect(done.pendingScope.map((item) => item.点位)).toEqual(['B-52'])
  })

  it('原包未领取时 B-53 迟到：必须领取更新后的包才能进入复查', () => {
    const original = exportHandoverPackage('B-51-B-53').package
    addLateRecord('B-53 涵洞', 9)

    const stale = claimHandoverPackage(original.id, { operator: '接班甲' })
    expect(stale.ok).toBe(false)
    expect(stale.needsUpdate).toBe(true)
    expect(stale.message).toContain('更新后的交接包')

    // 未领取的旧包被新版取代，新版把迟到补录一起带上。
    const updated = claimUpdatedHandoverPackage('B-51-B-53', { operator: '接班甲' })
    expect(updated.ok).toBe(true)
    expect(updated.package?.id).not.toBe(original.id)
    expect(updated.package?.已测水质编号).toContain('WATE-0009')
    expect(updated.acceptedScope.find((item) => item.点位 === 'B-53')?.迟到).toBe(true)
    expect(updated.lateEvidence.join('')).toContain('WATE-0009')
    expect(updated.package?.复查范围).toEqual(['B-51', 'B-52', 'B-53'])

    const done = completeHandoverRecheck('B-51-B-53')
    expect(done.completed.map((row) => row['水质登记编号']).sort()).toEqual(['WATE-0001', 'WATE-0009'])
    expect(done.pendingScope.map((item) => item.点位)).toEqual(['B-52'])
  })

  it('同一原包重复提交只生效一次，已办责任不撤销、不重复派发', () => {
    exportHandoverPackage('B-51-B-53')
    const first = claimHandoverPackage('B-51-B-53', { operator: '接班甲' })
    const second = claimHandoverPackage('B-51-B-53', { operator: '接班甲' })
    const third = claimHandoverPackage('B-51-B-53', { operator: '接班乙' })

    expect(first.alreadyClaimed).toBe(false)
    expect(second.alreadyClaimed).toBe(true)
    expect(third.alreadyClaimed).toBe(true)
    expect(allRows()['handover']).toHaveLength(1)
    expect(third.acceptedScope).toEqual(first.acceptedScope)

    // 签收后再迟到，待办内容更新但不新增、不改签收人。
    addLateRecord('B-53 涵洞', 9)
    const withLate = claimHandoverPackage('B-51-B-53', { operator: '接班乙' })
    expect(withLate.ok).toBe(true)
    expect(withLate.alreadyClaimed).toBe(true)
    expect(allRows()['handover']).toHaveLength(1)
    expect(allRows()['handover'][0]['接班人员']).toBe('接班甲')
  })

  it('原包与接办范围凭原巡查号回查', () => {
    const original = exportHandoverPackage('B-51-B-53').package
    claimHandoverPackage('B-51-B-53', { operator: '接班甲' })

    const byNumber = findHandoverPackages('B-51-B-53')
    expect(byNumber.map((pkg) => pkg.版本)).toEqual([1])
    expect(byNumber[0].原巡查号).toBe('B-51-B-53')
    expect(byNumber[0].已测水质编号).toEqual(['WATE-0001'])
    expect(getAcceptedScope('B-51-B-53').map((item) => item.点位)).toEqual(['B-51', 'B-52', 'B-53'])

    const overview = handoverOverview('B-51-B-53')
    expect(overview.patrolNo).toBe('B-51-B-53')
    expect(overview.latest?.id).toBe(original.id)
    expect(overview.packages).toHaveLength(1)
    expect(overview.completed).toEqual([])
  })

  it('重新完成确认不会重复写入，也不会撤销已办责任', () => {
    exportHandoverPackage('B-51-B-53')
    claimHandoverPackage('B-51-B-53', { operator: '接班甲' })

    const first = completeHandoverRecheck('B-51-B-53')
    expect(first.ok).toBe(true)
    expect(first.completed).toHaveLength(1)
    expect(first.pendingScope.map((item) => item.点位)).toEqual(['B-52', 'B-53'])

    const repeat = completeHandoverRecheck('B-51-B-53')
    expect(repeat.completed).toHaveLength(1)
    expect(repeat.blocked).toEqual([])
    expect(repeat.package?.已完成复查记录).toEqual(first.package?.已完成复查记录)

    const todo = allRows()['handover'][0]
    expect(todo.status).toBe('待确认')
    expect(todo.pending).toBe(true)
    expect(allRows()['handover']).toHaveLength(1)
  })

  it('同一份快照重复下载不产生新版本；数据变化才出新版', () => {
    const first = createHandoverPackage(allRows()['patrol'][0])
    const second = createHandoverPackage(allRows()['patrol'][0])
    expect(first.created).toBe(true)
    expect(second.created).toBe(false)
    expect(second.package.id).toBe(first.package.id)

    addLateRecord('B-53 涵洞', 9)
    const third = createHandoverPackage(allRows()['patrol'][0])
    expect(third.created).toBe(true)
    expect(third.package.版本).toBe(2)
    expect(third.package.已测水质编号).toContain('WATE-0009')
    // 未领取的旧版被标成已被更新，原巡查号仍能回查。
    expect(third.package.原巡查号).toBe('B-51-B-53')
    expect(findHandoverPackages('B-51-B-53').map((pkg) => pkg.状态)).toEqual(['已被更新', '待领取'])
  })

  it('交班待办已确认后，迟到补录不把它撤回、也不再派一单', () => {
    exportHandoverPackage('B-51-B-53')
    const claim = claimHandoverPackage('B-51-B-53', { operator: '接班甲' })
    const todoId = claim.handover?.id
    saveRows(
      'handover',
      allRows()['handover'].map((row) =>
        Number(row.id) === todoId ? { ...row, status: '已确认', pending: false } : row,
      ),
    )

    addLateRecord('B-53 涵洞', 9)
    const again = claimHandoverPackage('B-51-B-53', { operator: '接班甲' })
    const todo = allRows()['handover'].find((row) => Number(row.id) === todoId)

    expect(again.ok).toBe(true)
    expect(allRows()['handover']).toHaveLength(1)
    expect(todo?.status).toBe('已确认')
    expect(todo?.pending).toBe(false)
    expect(String(todo?.['待办事项'])).toContain('WATE-0009')
  })
})
