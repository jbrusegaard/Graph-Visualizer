<script setup lang="ts">
import TopBar from './TopBar.vue'
import SchemaSidebar from './SchemaSidebar.vue'
import ExploreView from './ExploreView.vue'
import ConsoleView from './ConsoleView.vue'

const tab = defineModel<'explore' | 'console'>('tab', { required: true })
</script>

<template>
  <div class="workspace">
    <TopBar v-model:tab="tab" />
    <div class="workspace-body">
      <SchemaSidebar />
      <main class="workspace-main">
        <ExploreView v-if="tab === 'explore'" />
        <ConsoleView v-else />
      </main>
    </div>
  </div>
</template>

<style scoped>
.workspace {
  height: 100%;
  display: flex;
  flex-direction: column;
}

.workspace-body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.workspace-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.placeholder {
  padding: var(--space-5);
}

.placeholder h2 {
  font-size: var(--text-lg);
  margin-bottom: var(--space-1);
}
</style>
