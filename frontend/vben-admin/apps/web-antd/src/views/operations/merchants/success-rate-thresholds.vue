<script lang="ts" setup>
import { computed, onMounted, reactive, ref } from 'vue';

import { useAccess } from '@vben/access';

import { message } from 'ant-design-vue';

import {
  assertRecentMfa,
  getManageMerchantSuccessRateThresholds,
  updateManageMerchantSuccessRateThresholds,
} from '#/api';

const { hasAccessByCodes } = useAccess();
const canRead = computed(() => hasAccessByCodes(['merchant:read']));
const canWrite = computed(() => hasAccessByCodes(['merchant:write']));
const loading = ref(false);
const configuration = reactive({
  criticalThresholdPercent: 20,
  goodThresholdPercent: 60,
  highThresholdPercent: 80,
  lowThresholdPercent: 40,
  mfaCode: '',
  updatedAt: '',
});

const levelRows = computed(() => [
  ['成功率较低', `< ${configuration.criticalThresholdPercent}%`, '红色'],
  [
    '成功率偏低',
    `${configuration.criticalThresholdPercent}% - ${configuration.lowThresholdPercent}%`,
    '橙色',
  ],
  [
    '成功率正常',
    `${configuration.lowThresholdPercent}% - ${configuration.goodThresholdPercent}%`,
    '蓝色',
  ],
  [
    '成功率较好',
    `${configuration.goodThresholdPercent}% - ${configuration.highThresholdPercent}%`,
    '绿色',
  ],
  ['成功率较高', `≥ ${configuration.highThresholdPercent}%`, '深绿色'],
]);

async function load() {
  if (!canRead.value) return;
  loading.value = true;
  try {
    Object.assign(
      configuration,
      await getManageMerchantSuccessRateThresholds(),
    );
  } finally {
    loading.value = false;
  }
}

async function save() {
  if (!canWrite.value) return;
  if (!configuration.mfaCode) {
    throw new TypeError('保存成功率阈值前必须输入当前 MFA 验证码。');
  }
  loading.value = true;
  try {
    await assertRecentMfa(configuration.mfaCode);
    Object.assign(
      configuration,
      await updateManageMerchantSuccessRateThresholds({
        criticalThresholdPercent: configuration.criticalThresholdPercent,
        lowThresholdPercent: configuration.lowThresholdPercent,
        goodThresholdPercent: configuration.goodThresholdPercent,
        highThresholdPercent: configuration.highThresholdPercent,
      }),
    );
    configuration.mfaCode = '';
    message.success('成功率阈值已立即生效，并已写入审计记录。');
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <main class="p-5">
    <a-card :bordered="false" title="商户成功率阈值">
      <a-empty v-if="!canRead" description="当前角色没有查看成功率阈值的权限" />
      <template v-else>
        <a-alert
          class="mb-4"
          show-icon
          type="info"
          message="所有商户统计页面共用这一套成功率等级"
          description="默认：低于 20% 为较低，20% 至 40% 为偏低，40% 至 60% 为正常，60% 至 80% 为较好，80% 及以上为较高。保存后立即按新阈值重新判级。"
        />
        <a-form layout="vertical" @submit.prevent="save">
          <a-row :gutter="16">
            <a-col :lg="6" :md="12" :xs="24">
              <a-form-item label="较低上限（%）">
                <a-input-number
                  v-model:value="configuration.criticalThresholdPercent"
                  :disabled="!canWrite"
                  :max="100"
                  :min="0"
                  :precision="2"
                  :step="0.01"
                  class="w-full"
                />
              </a-form-item>
            </a-col>
            <a-col :lg="6" :md="12" :xs="24">
              <a-form-item label="偏低上限（%）">
                <a-input-number
                  v-model:value="configuration.lowThresholdPercent"
                  :disabled="!canWrite"
                  :max="100"
                  :min="0"
                  :precision="2"
                  :step="0.01"
                  class="w-full"
                />
              </a-form-item>
            </a-col>
            <a-col :lg="6" :md="12" :xs="24">
              <a-form-item label="较好起点（%）">
                <a-input-number
                  v-model:value="configuration.goodThresholdPercent"
                  :disabled="!canWrite"
                  :max="100"
                  :min="0"
                  :precision="2"
                  :step="0.01"
                  class="w-full"
                />
              </a-form-item>
            </a-col>
            <a-col :lg="6" :md="12" :xs="24">
              <a-form-item label="较高起点（%）">
                <a-input-number
                  v-model:value="configuration.highThresholdPercent"
                  :disabled="!canWrite"
                  :max="100"
                  :min="0"
                  :precision="2"
                  :step="0.01"
                  class="w-full"
                />
              </a-form-item>
            </a-col>
          </a-row>
          <a-form-item v-if="canWrite" label="当前 MFA 验证码">
            <a-input-password
              v-model:value="configuration.mfaCode"
              :maxlength="6"
              autocomplete="one-time-code"
              inputmode="numeric"
              placeholder="请输入 6 位动态验证码"
            />
          </a-form-item>
          <a-form-item>
            <a-space>
              <a-button :loading="loading" @click="load">刷新</a-button>
              <a-button
                v-if="canWrite"
                :loading="loading"
                html-type="submit"
                type="primary"
              >
                保存并立即生效
              </a-button>
            </a-space>
          </a-form-item>
        </a-form>
        <a-descriptions :column="1" bordered size="small" title="当前等级规则">
          <a-descriptions-item
            v-for="[level, range, color] in levelRows"
            :key="level"
            :label="level"
          >
            {{ range }}（{{ color }}）
          </a-descriptions-item>
        </a-descriptions>
      </template>
    </a-card>
  </main>
</template>
