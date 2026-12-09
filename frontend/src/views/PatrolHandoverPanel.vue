<template>
  <section class="handover-panel" data-testid="handover-panel">
    <header class="handover-head">
      <div>
        <h4>现场交接包</h4>
        <p class="handover-hint">
          把本段巡查已测水质与复查范围交给下一班；下载后可在本面板继续办理。
        </p>
      </div>
      <button class="link" type="button" data-testid="handover-close" @click="$emit('close')">收起</button>
    </header>

    <label class="handover-field">
      <span>巡查号</span>
      <input v-model="patrolNo" :data-testid="'handover-patrol-no'" placeholder="例如 B-51-B-53" />
    </label>
    <label class="handover-field">
      <span>接班签收人</span>
      <input v-model="operator" data-testid="handover-operator" placeholder="接班人员姓名" />
    </label>

    <div class="page-actions">
      <button
        class="btn primary"
        type="button"
        data-testid="handover-download"
        :disabled="!patrolNo.trim() || busy"
        @click="download"
      >
        {{ busy ? '处理中…' : '下载现场交接包' }}
      </button>
      <button
        class="btn"
        type="button"
        data-testid="handover-claim"
        :disabled="!patrolNo.trim() || busy"
        @click="claim"
      >
        按包签收接办
      </button>
      <button
        class="btn"
        type="button"
        data-testid="handover-claim-updated"
        :disabled="!patrolNo.trim() || busy"
        @click="claimUpdated"
      >
        领取更新后的交接包
      </button>
      <button
        class="btn"
        type="button"
        data-testid="handover-complete"
        :disabled="!patrolNo.trim() || busy"
        @click="complete"
      >
        确认复查完成
      </button>
    </div>

    <p v-if="message" class="handover-message" data-testid="handover-message">{{ message }}</p>
    <p v-if="error" class="error-text" data-testid="handover-error">{{ error }}</p>

    <div v-if="overview.latest" class="handover-detail" data-testid="handover-detail">
      <p class="handover-line">
        当前包 <strong data-testid="handover-package-id">{{ overview.latest.id }}</strong>
        · 状态 {{ overview.latest.状态 }}
        · 巡查号 {{ overview.latest.巡查号 }}
      </p>
      <p class="handover-line" data-testid="handover-measured">
        已测水质：{{ overview.latest.已测水质编号.join('、') || '无' }}
      </p>
      <p class="handover-line" data-testid="handover-scope-head">交接包原列复查范围：{{ overview.latest.复查范围.join('、') || '无' }}</p>
      <p class="handover-line" data-testid="handover-accepted">
        实际接办范围：{{ overview.acceptedScope.map((item) => `${item.点位}（${item.状态}）`).join('、') || '未签收' }}
      </p>
      <p v-if="overview.lateEvidence.length" class="handover-line handover-late" data-testid="handover-late">
        迟到依据：{{ overview.lateEvidence.join('；') }}
      </p>
      <p class="handover-line" data-testid="handover-pending">
        未完成：{{ overview.pendingScope.map((item) => `${item.点位}（${item.状态}）`).join('、') || '无' }}
      </p>
      <p class="handover-line" data-testid="handover-completed">
        已完成复查：{{ overview.completed.map((item) => `${item['水质登记编号']}@${item['采样点位']}`).join('、') || '无' }}
      </p>

      <h6>交接包版本（凭原巡查号回查）</h6>
      <table class="data-table compact handover-table" data-testid="handover-versions">
        <thead>
          <tr><th>包编号</th><th>版本</th><th>状态</th><th>已测编号</th><th>签收人</th><th>被更新为</th></tr>
        </thead>
        <tbody>
          <tr v-for="pkg in overview.packages" :key="pkg.id" :data-testid="`handover-version-${pkg.id}`">
            <td>{{ pkg.id }}</td>
            <td>v{{ pkg.版本 }}</td>
            <td>{{ pkg.状态 }}</td>
            <td>{{ pkg.已测水质编号.join('、') || '—' }}</td>
            <td>{{ pkg.签收人 || '—' }}</td>
            <td>{{ pkg.被更新为 || '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="cross-empty">该巡查号还没有交接包，先下载一份即可。</p>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

// 交接包逻辑单独分在 patrol-handover，仅在巡查页打开此入口时加载。
import {
  claimHandoverPackage,
  claimUpdatedHandoverPackage,
  completeHandoverRecheck,
  exportHandoverPackage,
  handoverOverview,
} from '@/domain/patrol-handover'

const props = defineProps<{ initialPatrolNo?: string }>()
defineEmits<{ (event: 'close'): void }>()

const patrolNo = ref(props.initialPatrolNo || '')
const operator = ref('')
const busy = ref(false)
const message = ref('')
const error = ref('')
const overview = ref(handoverOverview(patrolNo.value || ''))

function refresh() {
  overview.value = handoverOverview(patrolNo.value.trim())
}

function saveFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

function download() {
  error.value = ''
  message.value = ''
  try {
    const { filename, content, package: pkg } = exportHandoverPackage(patrolNo.value.trim())
    saveFile(filename, content)
    message.value = `已生成交接包 ${pkg.id}：已测水质 ${pkg.已测水质编号.join('、') || '无'}；复查范围 ${pkg.复查范围.join('、')}`
    refresh()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '下载失败'
  }
}

function claim() {
  error.value = ''
  message.value = ''
  const result = claimHandoverPackage(patrolNo.value.trim(), { operator: operator.value.trim() })
  if (!result.ok) {
    error.value = result.message
  } else {
    message.value = result.message
  }
  refresh()
}

function claimUpdated() {
  error.value = ''
  message.value = ''
  const result = claimUpdatedHandoverPackage(patrolNo.value.trim(), { operator: operator.value.trim() })
  if (!result.ok) {
    error.value = result.message
  } else {
    message.value = result.message
  }
  refresh()
}

function complete() {
  error.value = ''
  message.value = ''
  const result = completeHandoverRecheck(patrolNo.value.trim(), { operator: operator.value.trim() })
  if (!result.ok) {
    error.value = result.message
  } else {
    message.value = result.message
  }
  refresh()
}

onMounted(refresh)
</script>
