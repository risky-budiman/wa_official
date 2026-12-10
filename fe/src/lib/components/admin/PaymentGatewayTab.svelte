<script lang="ts">
  import { apiRequest } from "$lib/api/client";
  import {
    Shield,
    Key,
    Check,
    Eye,
    EyeOff,
    Copy,
    Wallet,
    Zap,
    PlugZap,
    Loader2,
    AlertTriangle,
    CheckCircle2,
    Lock,
  } from "lucide-svelte";
  import { portal } from "$lib/admin/portal.svelte";
  import PageHeader from "$lib/components/ui/PageHeader.svelte";

  let showServerKey = $state(false);
  let isTesting = $state(false);
  let testResult = $state<{ ok: boolean; text: string } | null>(null);

  const canEdit = $derived(portal.canFinance);
  const m = $derived(portal.midtrans);
  const isSandbox = $derived(m.environment === "sandbox");
  const envName = $derived(isSandbox ? "Sandbox" : "Production");

  const webhookUrl = $derived(
    typeof window !== "undefined"
      ? `${window.location.origin}/api/v1/billing/midtrans-webhook`
      : "/api/v1/billing/midtrans-webhook",
  );

  // Sandbox keys start with "SB-"; a key of the other mode makes every payment fail
  function wrongEnv(key: string | undefined): boolean {
    const k = (key || "").trim();
    if (!k) return false;
    return isSandbox ? !k.startsWith("SB-") : k.startsWith("SB-");
  }
  const serverKeyWrong = $derived(wrongEnv(m.serverKey));
  const clientKeyWrong = $derived(wrongEnv(m.clientKey));
  const hasServerKey = $derived(Boolean(m.serverKey?.trim()) || Boolean(m.serverKeySet));
  const missingForEnable = $derived(m.isEnabled && (!hasServerKey || !m.clientKey?.trim()));
  const canSave = $derived(!serverKeyWrong && !clientKeyWrong && !missingForEnable);

  // One-line status at the top
  const status = $derived.by(() => {
    if (!m.isEnabled) return { tone: "muted", text: "Nonaktif — tenant membayar lewat transfer manual" };
    if (!hasServerKey || !m.clientKey) return { tone: "warn", text: "Aktif, tapi kunci belum lengkap" };
    return isSandbox
      ? { tone: "warn", text: "Aktif · Sandbox — pembayaran hanya simulasi, bukan uang sungguhan" }
      : { tone: "good", text: "Aktif · Production — menerima pembayaran sungguhan" };
  });

  async function handleSave(e: Event) {
    e.preventDefault();
    if (!canSave) return;
    portal.isSubmitting = true;
    const res = await apiRequest<any>("/super-admin/settings/payment", {
      method: "PUT",
      body: JSON.stringify({
        isEnabled: m.isEnabled,
        environment: m.environment,
        serverKey: m.serverKey?.trim() || undefined, // empty = keep the stored key
        clientKey: m.clientKey?.trim() || "",
        merchantId: m.merchantId?.trim() || "",
      }),
    });
    portal.isSubmitting = false;

    if (res.success) {
      if (res.data) portal.midtrans = res.data;
      showServerKey = false;
      portal.feedbackMessage = { text: "Konfigurasi pembayaran Midtrans berhasil disimpan!", type: "success" };
    } else {
      portal.feedbackMessage = { text: res.error || "Gagal menyimpan konfigurasi Midtrans", type: "error" };
    }
    setTimeout(() => (portal.feedbackMessage = null), 5000);
  }

  async function handleTest() {
    isTesting = true;
    testResult = null;
    const res = await apiRequest<any>("/super-admin/settings/payment/test", {
      method: "POST",
      body: JSON.stringify({
        environment: m.environment,
        serverKey: m.serverKey?.trim() || undefined,
      }),
    });
    isTesting = false;
    testResult = { ok: Boolean(res.success), text: res.message || res.error || "Tidak ada jawaban" };
  }

  function setEnv(env: "sandbox" | "production") {
    if (!canEdit) return;
    portal.midtrans.environment = env;
    testResult = null;
  }
</script>

<div class="space-y-6">
  <PageHeader
    title="Gateway Midtrans"
    description="Pembayaran langganan otomatis lewat Midtrans Snap: QRIS, Virtual Account, kartu kredit, dan e-wallet."
    icon={Wallet}
  >
    {#snippet meta()}
      <span
        class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold
          {status.tone === 'good'
            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
            : status.tone === 'warn'
              ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300'
              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}"
      >
        <span class="w-1.5 h-1.5 rounded-full {status.tone === 'good' ? 'bg-emerald-500' : status.tone === 'warn' ? 'bg-amber-500' : 'bg-slate-400'}"></span>
        {status.text}
      </span>
    {/snippet}
  </PageHeader>

  <div class="ui-card p-6 space-y-6 max-w-4xl">
    <!-- Channel switch -->
    <div class="flex items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-5">
      <div>
        <p class="text-sm font-semibold text-slate-900 dark:text-white">Terima pembayaran lewat Midtrans</p>
        <p class="text-xs text-slate-500 dark:text-slate-400">Jika dimatikan, tenant membayar dengan transfer manual yang dikonfirmasi tim Finance.</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={m.isEnabled}
        aria-label="Aktifkan channel Midtrans"
        disabled={!canEdit}
        onclick={() => (portal.midtrans.isEnabled = !portal.midtrans.isEnabled)}
        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60
          {m.isEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'}"
      >
        <span class="inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform {m.isEnabled ? 'translate-x-5' : 'translate-x-0.5'}"></span>
      </button>
    </div>

    {#if !canEdit}
      <div class="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
        <Lock class="w-4 h-4 shrink-0" />
        Hanya Super Admin dan Admin Finance yang bisa mengubah pengaturan ini.
      </div>
    {/if}

    <form onsubmit={handleSave} class="space-y-5">
      <!-- Environment -->
      <fieldset disabled={!canEdit}>
        <legend class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">Mode Midtrans</legend>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {#each [{ id: "sandbox", title: "Sandbox", desc: "Uji coba, tanpa uang sungguhan" }, { id: "production", title: "Production", desc: "Menerima pembayaran sungguhan" }] as opt (opt.id)}
            {@const active = m.environment === opt.id}
            <label
              class="p-3.5 rounded-xl border flex items-center gap-3 transition {canEdit ? 'cursor-pointer' : ''}
                {active
                  ? opt.id === 'sandbox'
                    ? 'bg-amber-500/10 border-amber-500/40 text-amber-900 dark:text-amber-200'
                    : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-900 dark:text-emerald-200'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'}"
            >
              <input
                type="radio"
                name="midtrans_env"
                value={opt.id}
                checked={active}
                onchange={() => setEnv(opt.id as "sandbox" | "production")}
              />
              <span>
                <span class="block text-xs font-bold">{opt.title}</span>
                <span class="block text-[11px] opacity-80">{opt.desc}</span>
              </span>
            </label>
          {/each}
        </div>
      </fieldset>

      <!-- Server Key -->
      <div>
        <label for="mt_server_key" class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
          Server Key {envName}
        </label>
        <div class="relative">
          <Key class="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            id="mt_server_key"
            type={showServerKey ? "text" : "password"}
            autocomplete="off"
            bind:value={portal.midtrans.serverKey}
            disabled={!canEdit}
            placeholder={m.serverKeySet
              ? `Tersimpan (${m.serverKeyHint}) — kosongkan untuk tetap memakai`
              : isSandbox ? "SB-Mid-server-..." : "Mid-server-..."}
            aria-invalid={serverKeyWrong}
            class="ui-input pl-10 pr-10 font-mono {serverKeyWrong ? '!border-rose-400' : ''}"
          />
          <button
            type="button"
            onclick={() => (showServerKey = !showServerKey)}
            aria-label={showServerKey ? "Sembunyikan Server Key" : "Tampilkan Server Key"}
            class="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
          >
            {#if showServerKey}<EyeOff class="w-4 h-4" />{:else}<Eye class="w-4 h-4" />{/if}
          </button>
        </div>
        {#if serverKeyWrong}
          <p class="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
            Ini bukan kunci {envName}. Kunci Sandbox diawali "SB-", kunci Production tidak.
          </p>
        {:else if m.serverKeySet}
          <p class="text-[11px] text-emerald-700 dark:text-emerald-400 mt-1 flex items-center gap-1">
            <CheckCircle2 class="w-3 h-3" /> Server Key tersimpan (berakhiran {m.serverKeyHint}). Demi keamanan tidak ditampilkan; isi kolom ini hanya untuk menggantinya.
          </p>
        {:else}
          <p class="text-[11px] text-slate-400 mt-1">Midtrans Dashboard → Settings → Access Keys</p>
        {/if}
      </div>

      <!-- Client Key -->
      <div>
        <label for="mt_client_key" class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
          Client Key {envName}
        </label>
        <div class="relative">
          <Shield class="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            id="mt_client_key"
            type="text"
            autocomplete="off"
            bind:value={portal.midtrans.clientKey}
            disabled={!canEdit}
            placeholder={isSandbox ? "SB-Mid-client-..." : "Mid-client-..."}
            aria-invalid={clientKeyWrong}
            class="ui-input pl-10 pr-4 font-mono {clientKeyWrong ? '!border-rose-400' : ''}"
          />
        </div>
        {#if clientKeyWrong}
          <p class="text-[11px] text-rose-600 dark:text-rose-400 mt-1">Ini bukan kunci {envName}.</p>
        {/if}
      </div>

      <!-- Merchant ID -->
      <div>
        <label for="mt_merchant_id" class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
          Merchant ID <span class="font-normal text-slate-400">(opsional)</span>
        </label>
        <input
          id="mt_merchant_id"
          type="text"
          autocomplete="off"
          bind:value={portal.midtrans.merchantId}
          disabled={!canEdit}
          placeholder="G123456789"
          class="ui-input font-mono"
        />
      </div>

      <!-- Connection test -->
      <div class="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p class="text-xs font-bold text-slate-800 dark:text-slate-200">Uji koneksi ke Midtrans</p>
            <p class="text-[11px] text-slate-500 dark:text-slate-400">
              Memeriksa Server Key {m.serverKey?.trim() ? "yang baru diketik" : "yang tersimpan"} ke Midtrans {envName}. Tidak membuat transaksi.
            </p>
          </div>
          <button
            type="button"
            onclick={handleTest}
            disabled={isTesting || !hasServerKey || serverKeyWrong}
            class="ui-btn-secondary shrink-0 text-xs flex items-center gap-1.5 disabled:opacity-50"
          >
            {#if isTesting}<Loader2 class="w-3.5 h-3.5 animate-spin" />{:else}<PlugZap class="w-3.5 h-3.5" />{/if}
            {isTesting ? "Menguji…" : "Uji Koneksi"}
          </button>
        </div>
        {#if testResult}
          <p
            role="status"
            class="flex items-start gap-1.5 text-xs font-medium {testResult.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}"
          >
            {#if testResult.ok}<CheckCircle2 class="w-4 h-4 shrink-0" />{:else}<AlertTriangle class="w-4 h-4 shrink-0" />{/if}
            {testResult.text}
          </p>
        {/if}
      </div>

      <!-- Webhook URL -->
      <div class="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/60 space-y-2">
        <div class="flex items-center justify-between gap-3">
          <span class="text-xs font-bold text-indigo-900 dark:text-indigo-300 flex items-center gap-1.5">
            <Zap class="w-4 h-4 text-indigo-500" />
            Payment Notification URL (Webhook)
          </span>
          <button
            type="button"
            onclick={() => portal.copyToClipboard(webhookUrl, "webhook_url")}
            class="py-1 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shadow-xs"
          >
            {#if portal.copiedText === "webhook_url"}
              <Check class="w-3 h-3" /><span>Tersalin</span>
            {:else}
              <Copy class="w-3 h-3" /><span>Salin</span>
            {/if}
          </button>
        </div>
        <div class="font-mono text-xs bg-white dark:bg-slate-900 p-2 rounded-lg border border-indigo-100 dark:border-indigo-900 text-slate-700 dark:text-slate-200 break-all select-all">
          {webhookUrl}
        </div>
        <p class="text-[11px] text-slate-500 dark:text-slate-400">
          Tempel di Midtrans Dashboard → <strong>Settings → Configuration → Payment Notification URL</strong>
          (lakukan untuk mode {envName}). Masa aktif tenant diperpanjang otomatis saat pembayaran berhasil;
          notifikasi tanpa tanda tangan Server Key yang benar selalu ditolak.
        </p>
      </div>

      {#if canEdit}
        <div class="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-3">
          {#if missingForEnable}
            <p class="text-[11px] text-amber-700 dark:text-amber-400 sm:mr-auto">
              Isi Server Key dan Client Key dulu, atau matikan channel.
            </p>
          {/if}
          <button
            type="submit"
            disabled={portal.isSubmitting || !canSave}
            class="py-2 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <Check class="w-4 h-4 stroke-[3]" />
            <span>{portal.isSubmitting ? "Menyimpan..." : "Simpan Konfigurasi"}</span>
          </button>
        </div>
      {/if}
    </form>
  </div>
</div>
