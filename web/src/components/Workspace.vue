<script setup lang="ts">
import TopBar from './TopBar.vue'
import SchemaSidebar from './SchemaSidebar.vue'

const tab = defineModel<'explore' | 'console'>('tab', { required: true })
</script>

<template>
  <div class="workspace">
    <TopBar v-model:tab="tab" />
    <div class="workspace-body">
      <SchemaSidebar />
      <main class="workspace-main">
        <section v-if="tab === 'explore'" class="placeholder">
          <h2>Explore</h2>
          <p class="hint">Pick a label in the sidebar to browse its elements.</p>
        </section>
        <section v-else class="placeholder">
          <h2>Console</h2>
          <p class="hint">Run Gremlin against the connected server.</p>
        </section>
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
  overflow: auto;
  padding: var(--space-5);
}

.placeholder h2 {
  font-size: var(--text-lg);
  margin-bottom: var(--space-1);
}
</style>
