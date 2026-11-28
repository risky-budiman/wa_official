<script lang="ts">
  import Sidebar from '$lib/components/layout/Sidebar.svelte';
  import Header from '$lib/components/layout/Header.svelte';
  import { authStore } from '$lib/stores/auth.svelte';
  import { apiRequest } from '$lib/api/client';
  import { goto } from '$app/navigation';
  import { onMount } from 'svelte';

  interface Props {
    children?: import('svelte').Snippet;
  }
  let { children }: Props = $props();

  function checkRouteAccess() {
    if (!authStore.isLoading) {
      if (!authStore.isAuthenticated) {
        goto('/login');
      } else if (authStore.isPlatformStaff && !authStore.isImpersonating) {
        // Akun Administrator Platform murni berdiri sendiri dan tidak boleh masuk ke portal tenant
        goto('/administrator');
      }
    }
  }

  // Presence heartbeat: tells the server this tab is open, so chats are only handed to people who are
  // really here. The reply carries the stored status (the server sets idle people Offline).
  async function sendHeartbeat() {
    if (!authStore.isAuthenticated || authStore.isPlatformStaff || authStore.isImpersonating || !authStore.user) return;
    try {
      const res: any = await apiRequest('/users/me/heartbeat', { method: 'POST' });
      if (res?.success && typeof res.isOnline === 'boolean' && authStore.user && authStore.user.isOnline !== res.isOnline) {
        authStore.user.isOnline = res.isOnline;
        localStorage.setItem('wa_crm_user', JSON.stringify(authStore.user));
      }
    } catch (_) {}
  }

  onMount(() => {
    checkRouteAccess();
    sendHeartbeat();
    const timer = setInterval(sendHeartbeat, 60000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') sendHeartbeat();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  });

  $effect(() => {
    checkRouteAccess();
  });
</script>

<div class="flex h-screen w-full bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden font-sans transition-colors duration-200">
  <Sidebar />

  <div class="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
    <Header />
    <main class="flex-1 overflow-y-auto min-h-0 bg-slate-50 dark:bg-slate-950">
      {@render children?.()}
    </main>
  </div>
</div>
