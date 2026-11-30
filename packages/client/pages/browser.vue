<script setup lang="ts">
import { BrowserPanel } from "../modules/browser/index.ts";

const url = new URLSearchParams(location.hash.slice(1)).get("url") ?? undefined;
</script>

<template>
  <BrowserPanel class="standalone-browser" :url="url" standalone />
</template>

<style scoped>
.standalone-browser {
  height: 100dvh;
}
</style>
