<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import ThemeToggle from './ThemeToggle.vue'
import { useConnectionsStore, type ConnectionProfile } from '../stores/connections'

const connections = useConnectionsStore()
const localError = ref('')

const form = reactive({
  id: '',
  name: '',
  url: '',
  username: '',
  password: '',
  traversalSource: 'g',
  insecureSkipVerify: false,
})

function newProfileId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

onMounted(() => {
  const prefill = new URLSearchParams(window.location.search).get('url')
  if (prefill) {
    form.url = prefill
  }
})

function loadProfile(p: ConnectionProfile) {
  form.id = p.id
  form.name = p.name
  form.url = p.url
  form.username = p.username ?? ''
  form.password = ''
  form.traversalSource = p.traversalSource ?? 'g'
  form.insecureSkipVerify = p.insecureSkipVerify ?? false
  localError.value = ''
}

function removeProfile(id: string) {
  connections.removeProfile(id)
  if (form.id === id) {
    form.id = ''
  }
}

async function submit() {
  const rawUrl = form.url.trim()
  if (!/^wss?:\/\//.test(rawUrl)) {
    localError.value = 'Enter a ws:// or wss:// server URL'
    return
  }
  try {
    const parsed = new URL(rawUrl)
    if (parsed.username || parsed.password) {
      localError.value = 'Remove credentials from the URL and use the username and password fields.'
      return
    }
  } catch {
    localError.value = 'Enter a valid ws:// or wss:// server URL'
    return
  }
  localError.value = ''
  const profile: ConnectionProfile = {
    id: form.id || newProfileId(),
    name: form.name.trim() || form.url.trim(),
    url: rawUrl,
    username: form.username.trim() || undefined,
    traversalSource: form.traversalSource.trim() || 'g',
    insecureSkipVerify: form.insecureSkipVerify,
  }
  connections.setPassword(profile.id, form.password)
  await connections.connect(profile)
}
</script>

<template>
  <div class="connect-screen">
    <div class="connect-card">
      <header class="connect-head">
        <div class="connect-heading">
          <h1>gremlin-viewer</h1>
          <p class="hint">Connect to a Gremlin server to browse its graph.</p>
        </div>
        <ThemeToggle />
      </header>
      <div class="connect-grid">
        <aside class="profiles">
          <h2>Saved connections</h2>
          <ul v-if="connections.profiles.length" class="profile-list">
            <li v-for="p in connections.profiles" :key="p.id" :class="{ active: p.id === form.id }">
              <button type="button" class="profile-main" @click="loadProfile(p)">
                <span class="profile-name">{{ p.name }}</span>
                <span class="profile-url mono">{{ p.url }}</span>
              </button>
              <button
                type="button"
                class="icon-btn"
                title="Remove saved connection"
                aria-label="Remove saved connection"
                @click="removeProfile(p.id)"
              >
                ×
              </button>
            </li>
          </ul>
          <p v-else class="hint">No saved connections yet.</p>
        </aside>
        <form class="connect-form" @submit.prevent="submit">
          <label class="field">
            <span>Name</span>
            <input v-model="form.name" class="input" placeholder="Local TinkerGraph" />
          </label>
          <label class="field">
            <span>Server URL</span>
            <input v-model="form.url" class="input mono" placeholder="ws://localhost:8182/gremlin" required />
          </label>
          <div class="row">
            <label class="field">
              <span>Username</span>
              <input v-model="form.username" class="input" autocomplete="username" />
            </label>
            <label class="field">
              <span>Password</span>
              <input v-model="form.password" type="password" class="input" autocomplete="current-password" />
            </label>
          </div>
          <div class="row">
            <label class="field">
              <span>Traversal source</span>
              <input v-model="form.traversalSource" class="input mono" placeholder="g" />
            </label>
            <label class="check">
              <input v-model="form.insecureSkipVerify" type="checkbox" />
              <span>Skip TLS verification (dev only)</span>
            </label>
          </div>
          <p v-if="localError || connections.error" class="error" role="alert">
            {{ localError || connections.error }}
          </p>
          <button class="btn-primary" type="submit" :disabled="connections.status === 'connecting'">
            {{ connections.status === 'connecting' ? 'Connecting…' : 'Connect' }}
          </button>
        </form>
      </div>
    </div>
  </div>
</template>

<style scoped>
.connect-screen {
  min-height: 100%;
  display: grid;
  place-items: center;
  padding: var(--space-6);
  background:
    radial-gradient(circle, var(--paper-dot) 0.8px, transparent 0.9px) 0 0 / 16px 16px,
    var(--bg);
}

.connect-card {
  width: min(820px, 100%);
  background: var(--bg-panel);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 30px;
  box-shadow: var(--shadow-md);
}

.connect-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-5);
}

.connect-heading {
  min-width: 0;
}

.connect-head h1 {
  font-size: 30px;
  font-family: var(--font-serif);
  font-weight: 600;
  letter-spacing: -0.035em;
  line-height: 1.05;
}

.connect-head .hint {
  margin-top: 7px;
  font-size: 12px;
}

.connect-grid {
  display: grid;
  grid-template-columns: 220px 1fr;
  gap: var(--space-6);
}

.profiles h2,
.connect-form .field span {
  display: block;
  font-size: 9px;
  font-weight: 600;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--fg-muted);
  margin-bottom: 4px;
}

.profiles h2 {
  margin-bottom: var(--space-2);
}

.profile-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.profile-list li {
  display: flex;
  align-items: stretch;
  border: 1px solid transparent;
  border-radius: 3px;
}

.profile-list li.active {
  border-color: var(--border);
  background: var(--bg-panel);
  box-shadow: inset 2px 0 0 var(--rust);
}

.profile-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 5px 8px;
  border: 0;
  background: transparent;
  cursor: pointer;
  text-align: left;
}

.profile-name {
  font-size: var(--text-sm);
  font-weight: 600;
}

.profile-url {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fg-muted);
}

.icon-btn {
  border: 0;
  background: transparent;
  color: var(--fg-muted);
  cursor: pointer;
  padding: 0 8px;
  font-size: var(--text-lg);
}

.icon-btn:hover {
  color: var(--danger);
}

.connect-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-3);
  align-items: end;
}

.check {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
  color: var(--fg-muted);
  padding-bottom: 6px;
}

@media (max-width: 640px) {
  .connect-grid {
    grid-template-columns: 1fr;
  }
}
</style>
