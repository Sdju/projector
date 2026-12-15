<script setup lang="ts">
/** Общий заголовок списка изменённых файлов: подпись, счётчик, +/− и ряд outline-кнопок справа. */
defineProps<{
  title: string;
  count?: string | number;
}>();
</script>

<template>
  <div class="head">
    <h3>
      {{ title }}
      <span v-if="count !== undefined">{{ count }}</span>
      <slot name="totals" />
    </h3>
    <div class="actions">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sp-2);
  margin: 0 0 var(--sp-2);
}
h3 {
  display: flex;
  align-items: baseline;
  flex: 1;
  min-width: 0;
  gap: 8px;
  margin: 0;
  font-size: var(--fs-2xs);
  letter-spacing: var(--track-label);
  text-transform: uppercase;
  font-weight: 500;
  color: var(--muted);
}
h3 span {
  color: var(--faint);
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-2);
  margin-left: auto;
}
</style>
