<script setup lang="ts">
import { UiInline } from "../../../../ui/UiInline/index.ts";
import type { IssueUser } from "@ai-projector/core/modules/workspace/index.ts";
import { UiAvatar } from "../../../../ui/UiAvatar/index.ts";
defineProps<{ author: IssueUser; size: 16 | 18 }>();
</script>

<template>
  <UiInline as="span" inline :gap="1.25" justify="normal" class="author">
    <UiAvatar :src="author.avatarUrl" :alt="author.login" :size="size" />
    {{ author.login }}
  </UiInline>
</template>

<style scoped>
.author {
  font-family: var(--mono);
  color: var(--text-2);
}
</style>
