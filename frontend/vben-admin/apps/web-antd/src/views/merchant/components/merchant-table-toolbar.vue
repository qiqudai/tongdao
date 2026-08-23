<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';

type TableDensity = 'compact' | 'default' | 'relaxed' | 'slim';

const props = withDefaults(
  defineProps<{
    hasActionColumn?: boolean;
    heightLimited?: boolean;
    loading?: boolean;
    reload?: () => Promise<void> | void;
  }>(),
  {
    hasActionColumn: false,
    heightLimited: false,
    loading: false,
    reload: () => undefined,
  },
);

const root = ref<HTMLElement>();
const density = ref<TableDensity>('default');
const bordered = ref(false);
const fixedActionColumn = ref(true);
const fullscreenError = ref('');
const isFullscreen = ref(false);
const reloadError = ref('');
const striped = ref(false);
const unrestrictedHeight = ref(false);
const headerBackground = ref(false);
const tableClass = computed(() => ({
  'merchant-table-density-compact': density.value === 'compact',
  'merchant-table-density-default': density.value === 'default',
  'merchant-table-density-relaxed': density.value === 'relaxed',
  'merchant-table-density-slim': density.value === 'slim',
  'merchant-table-header-background': headerBackground.value,
  'merchant-table-height-limited':
    props.heightLimited && !unrestrictedHeight.value,
  'merchant-table-striped': striped.value,
}));
const tableSize = computed<'middle' | 'small'>(() =>
  density.value === 'compact' || density.value === 'slim' ? 'small' : 'middle',
);

function syncFullscreenState() {
  isFullscreen.value = document.fullscreenElement === root.value;
}

async function toggleFullscreen() {
  fullscreenError.value = '';
  if (!root.value) return;

  try {
    if (document.fullscreenElement === root.value) {
      await document.exitFullscreen();
    } else if (root.value.requestFullscreen) {
      await root.value.requestFullscreen();
    } else {
      fullscreenError.value = '当前浏览器不支持表格全屏。';
    }
  } catch {
    fullscreenError.value = '表格全屏切换失败，请检查浏览器权限后重试。';
  }
}

async function reloadTable() {
  reloadError.value = '';
  if (!props.reload) return;

  try {
    await props.reload();
  } catch {
    reloadError.value =
      '列表刷新失败，已保留当前结果，请检查筛选条件或网络后重试。';
  }
}

onMounted(() =>
  document.addEventListener('fullscreenchange', syncFullscreenState),
);
onBeforeUnmount(() =>
  document.removeEventListener('fullscreenchange', syncFullscreenState),
);
</script>

<template>
  <section ref="root" class="merchant-table-toolbar">
    <div class="merchant-table-toolbar__controls">
      <span class="merchant-table-toolbar__title">表格工具</span>
      <a-space wrap>
        <a-button
          aria-label="刷新列表"
          data-testid="merchant-table-refresh"
          title="刷新列表"
          type="text"
          :loading="loading"
          @click="reloadTable"
        >
          ↻
        </a-button>
        <label
          class="merchant-table-toolbar__density"
          for="merchant-table-density"
        >
          密度
          <select
            id="merchant-table-density"
            v-model="density"
            data-testid="merchant-table-density"
          >
            <option value="compact">紧凑</option>
            <option value="slim">精简</option>
            <option value="default">默认</option>
            <option value="relaxed">宽松</option>
          </select>
        </label>
        <a-button
          aria-label="表格全屏"
          data-testid="merchant-table-fullscreen"
          title="表格全屏"
          type="text"
          @click="toggleFullscreen"
        >
          {{ isFullscreen ? '⤢' : '⛶' }}
        </a-button>
        <a-popover placement="bottomRight" trigger="click">
          <template #content>
            <div class="merchant-table-toolbar__settings">
              <label><input v-model="striped" type="checkbox" /> 斑马纹</label>
              <label><input v-model="bordered" type="checkbox" /> 边框</label>
              <label><input v-model="headerBackground" type="checkbox" />
                表头背景</label>
              <label v-if="hasActionColumn"><input v-model="fixedActionColumn" type="checkbox" />
                固定操作列</label>
              <label v-if="heightLimited"><input v-model="unrestrictedHeight" type="checkbox" />
                不限制高度</label>
            </div>
          </template>
          <a-button
            aria-label="表格样式"
            data-testid="merchant-table-style"
            title="表格样式"
            type="text"
          >
            ⚙
          </a-button>
        </a-popover>
      </a-space>
    </div>
    <p v-if="reloadError" class="merchant-table-toolbar__error" role="alert">
      {{ reloadError }}
    </p>
    <p
      v-if="fullscreenError"
      class="merchant-table-toolbar__error"
      role="alert"
    >
      {{ fullscreenError }}
    </p>
    <div class="merchant-table-toolbar__content" :class="tableClass">
      <slot
        :bordered="bordered"
        :fixed-action-column="fixedActionColumn"
        :table-class="tableClass"
        :table-size="tableSize"
        :unrestricted-height="unrestrictedHeight"
      ></slot>
    </div>
  </section>
</template>

<style scoped>
.merchant-table-toolbar {
  min-width: 0;
}

.merchant-table-toolbar:fullscreen {
  box-sizing: border-box;
  min-height: 100%;
  padding: 20px;
  overflow: auto;
  background: var(--vben-bg-color, #fff);
}

.merchant-table-toolbar__controls {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: flex-end;
  margin-bottom: 12px;
}

.merchant-table-toolbar__title {
  margin-right: auto;
  font-size: 13px;
  color: rgb(107 114 128);
}

.merchant-table-toolbar__density {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  font-size: 13px;
  color: rgb(75 85 99);
}

.merchant-table-toolbar__density select {
  min-width: 78px;
  height: 30px;
  padding: 0 6px;
  background: transparent;
  border: 1px solid rgb(217 217 217);
  border-radius: 6px;
}

.merchant-table-toolbar__settings {
  display: grid;
  gap: 8px;
  min-width: 130px;
}

.merchant-table-toolbar__settings label {
  display: flex;
  gap: 6px;
  align-items: center;
}

.merchant-table-toolbar__error {
  margin: -4px 0 12px;
  font-size: 13px;
  color: rgb(220 38 38);
}

.merchant-table-height-limited {
  max-height: 60vh;
  overflow: auto;
}

.merchant-table-striped :deep(.ant-table-tbody > tr:nth-child(even) > td) {
  background: rgb(249 250 251);
}

.merchant-table-header-background :deep(.ant-table-thead > tr > th) {
  background: rgb(243 244 246);
}

.merchant-table-density-compact :deep(.ant-table-tbody > tr > td),
.merchant-table-density-compact :deep(.ant-table-thead > tr > th) {
  padding-top: 2px;
  padding-bottom: 2px;
}

.merchant-table-density-slim :deep(.ant-table-tbody > tr > td),
.merchant-table-density-slim :deep(.ant-table-thead > tr > th) {
  padding-top: 6px;
  padding-bottom: 6px;
}

.merchant-table-density-relaxed :deep(.ant-table-tbody > tr > td),
.merchant-table-density-relaxed :deep(.ant-table-thead > tr > th) {
  padding-top: 16px;
  padding-bottom: 16px;
}
</style>
