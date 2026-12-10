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
    Store,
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

  // Short chip in the header; the summary card explains it
  const status = $derived.by(() => {
    if (!m.isEnabled) return { tone: "muted", text: "Nonaktif" };
    if (!hasServerKey || !m.clientKey?.trim()) return { tone: "warn", text: "Kunci belum lengkap" };
    return isSandbox ? { tone: "warn", text: "Aktif · Sandbox" } : { tone: "good", text: "Aktif · Production" };
  });

  const summary = $derived([
    {
      label: "Channel",
      value: m.isEnabled ? "Aktif" : "Nonaktif",
      tone: m.isEnabled ? "good" : "muted",
      note: m.isEnabled ? "Lewat Midtrans Snap" : "Tenant pakai transfer manual",
    },
    {
      label: "Mode",
      value: envName,
      tone: isSandbox ? "warn" : "good",
      note: isSandbox ? "Simulasi" : "Uang sungguhan",
    },
    {
      label: "Server Key",
      value: m.serverKey?.trim() ? "Baru diisi, belum disimpan" : m.serverKeySet ? `Tersimpan (${m.serverKeyHint})` : "Belum diisi",
      tone: serverKeyWrong ? "bad" : m.serverKey?.trim() ? "warn" : m.serverKeySet ? "good" : "muted",
      note: serverKeyWrong ? `Bukan kunci ${envName}` : "",
    },
    {
      label: "Client Key",
      value: m.clientKey?.trim() ? "Terisi" : "Belum diisi",
      tone: clientKeyWrong ? "bad" : m.clientKey?.trim() ? "good" : "muted",
      note: clientKeyWrong ? `Bukan kunci ${envName}` : "",
    },
  ]);

  const toneDot: Record<string, string> = {
    good: "bg-emerald-500",
    warn: "bg-amber-500",
    bad: "bg-rose-500",
    muted: "bg-slate-300 dark:bg-slate-600",
  };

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
    description="Pembayaran langganan otomatis lewat Midtrans Snap: QRIS, Virtual Account, kartu kredit, dan e‑wallet."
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
        <span class="h-1.5 w-1.5 rounded-full {toneDot[status.tone]}"></span>
        {status.text}
      </span>
    {/snippet}
  </PageHeader>

  {#if !canEdit}
    <div class="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
      <Lock class="h-4 w-4 shrink-0" />
      Hanya Super Admin dan Admin Finance yang bisa mengubah pengaturan ini.
    </div>
  {/if}

  <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
    <!-- Settings -->
    <form onsubmit={handleSave} class="ui-card overflow-hidden lg:col-span-2">
      <!-- Channel switch -->
      <div class="flex items-center justify-between gap-6 p-6">
        <div class="min-w-0">
          <p class="text-sm font-semibold text-slate-900 dark:text-white">Terima pembayaran lewat Midtrans</p>
          <p class="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            Jika dimatikan, tenant membayar dengan transfer manual yang dikonfirmasi tim Finance.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={m.isEnabled}
          aria-label="Aktifkan channel Midtrans"
          disabled={!canEdit}
          onclick={() => (portal.midtrans.isEnabled = !portal.midtrans.isEnabled)}
          class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60
            {m.isEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'}"
        >
          <span class="inline-block h-5 w-5 rounded-full bg-white shadow transition-transform {m.isEnabled ? 'translate-x-5' : 'translate-x-0.5'}"></span>
        </button>
      </div>

      <div class="space-y-6 border-t border-slate-100 p-6 dark:border-slate-800">
        <!-- Environment -->
        <fieldset disabled={!canEdit}>
          <legend class="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-300">Mode</legend>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {#each [{ id: "sandbox", title: "Sandbox", desc: "Uji coba, tanpa uang sungguhan" }, { id: "production", title: "Production", desc: "Menerima pembayaran sungguhan" }] as opt (opt.id)}
              {@const active = m.environment === opt.id}
              <label
                class="flex items-center gap-3 rounded-xl border px-4 py-3 transition-colors {canEdit ? 'cursor-pointer' : ''}
                  {active
                    ? opt.id === 'sandbox'
                      ? 'border-amber-400/60 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-500/10'
                      : 'border-emerald-400/60 bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10'
                    : 'border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50'}"
              >
                <input
                  type="radio"
                  name="midtrans_env"
                  value={opt.id}
                  checked={active}
                  onchange={() => setEnv(opt.id as "sandbox" | "production")}
                  class="h-4 w-4 shrink-0 {opt.id === 'sandbox' ? 'accent-amber-500' : 'accent-emerald-600'}"
                />
                <span class="min-w-0">
                  <span class="block text-sm font-semibold text-slate-900 dark:text-white">{opt.title}</span>
                  <span class="block text-xs text-slate-500 dark:text-slate-400">{opt.desc}</span>
                </span>
              </label>
            {/each}
          </div>
        </fieldset>

        <!-- Server Key -->
        <div>
          <label for="mt_server_key" class="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-300">
            Server Key {envName}
          </label>
          <div class="relative">
            <Key class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="mt_server_key"
              type={showServerKey ? "text" : "password"}
              autocomplete="off"
              spellcheck="false"
              bind:value={portal.midtrans.serverKey}
              disabled={!canEdit}
              placeholder={m.serverKeySet
                ? `Tersimpan (${m.serverKeyHint}) — kosongkan untuk tetap memakai`
                : isSandbox ? "SB-Mid-server-…" : "Mid-server-…"}
              aria-invalid={serverKeyWrong}
              class="ui-input pl-10 pr-11 font-mono {serverKeyWrong ? '!border-rose-400' : ''}"
            />
            <button
              type="button"
              onclick={() => (showServerKey = !showServerKey)}
              aria-label={showServerKey ? "Sembunyikan Server Key" : "Tampilkan Server Key"}
              class="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              {#if showServerKey}<EyeOff class="h-4 w-4" />{:else}<Eye class="h-4 w-4" />{/if}
            </button>
          </div>
          {#if serverKeyWrong}
            <p class="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
              Ini bukan kunci {envName}. Kunci Sandbox diawali "SB-", kunci Production tidak.
            </p>
          {:else if m.serverKeySet}
            <p class="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              Demi keamanan kunci yang tersimpan tidak ditampilkan. Isi kolom ini hanya untuk menggantinya.
            </p>
          {:else}
            <p class="mt-1.5 text-xs text-slate-500 dark:text-slate-400">Midtrans Dashboard → Settings → Access Keys</p>
          {/if}
        </div>

        <div class="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <!-- Client Key -->
          <div>
            <label for="mt_client_key" class="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-300">
              Client Key {envName}
            </label>
            <div class="relative">
              <Shield class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="mt_client_key"
                type="text"
                autocomplete="off"
                spellcheck="false"
                bind:value={portal.midtrans.clientKey}
                disabled={!canEdit}
                placeholder={isSandbox ? "SB-Mid-client-…" : "Mid-client-…"}
                aria-invalid={clientKeyWrong}
                class="ui-input pl-10 font-mono {clientKeyWrong ? '!border-rose-400' : ''}"
              />
            </div>
            {#if clientKeyWrong}
              <p class="mt-1.5 text-xs text-rose-600 dark:text-rose-400">Ini bukan kunci {envName}.</p>
            {/if}
          </div>

          <!-- Merchant ID -->
          <div>
            <label for="mt_merchant_id" class="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-300">
              Merchant ID <span class="font-normal text-slate-400">(opsional)</span>
            </label>
            <div class="relative">
              <Store class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="mt_merchant_id"
                type="text"
                autocomplete="off"
                spellcheck="false"
                bind:value={portal.midtrans.merchantId}
                disabled={!canEdit}
                placeholder="G123456789"
                class="ui-input pl-10 font-mono"
              />
            </div>
          </div>
        </div>
      </div>

      <!-- Webhook -->
      <div class="border-t border-slate-100 p-6 dark:border-slate-800">
        <div class="flex items-center justify-between gap-4">
          <div class="min-w-0">
            <p class="text-sm font-semibold text-slate-700 dark:text-slate-300">URL notifikasi (webhook)</p>
            <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Tempel di Midtrans Dashboard → Settings → Configuration → Payment Notification URL, untuk mode {envName}.
            </p>
          </div>
        </div>
        <div class="mt-3 flex items-stretch gap-2">
          <div class="relative min-w-0 flex-1">
            <Zap class="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              readonly
              value={webhookUrl}
              aria-label="URL webhook Midtrans"
              onfocus={(e) => (e.currentTarget as HTMLInputElement).select()}
              class="ui-input pl-10 font-mono text-slate-600 dark:text-slate-300"
            />
          </div>
          <button
            type="button"
            onclick={() => portal.copyToClipboard(webhookUrl, "webhook_url")}
            class="ui-btn-secondary shrink-0"
          >
            {#if portal.copiedText === "webhook_url"}
              <Check class="h-4 w-4 text-emerald-600" /><span>Tersalin</span>
            {:else}
              <Copy class="h-4 w-4" /><span>Salin</span>
            {/if}
          </button>
        </div>
        <p class="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          Masa aktif tenant diperpanjang otomatis saat pembayaran berhasil. Notifikasi tanpa tanda tangan Server Key yang benar selalu ditolak.
        </p>
      </div>

      {#if canEdit}
        <div class="flex flex-col-reverse gap-3 border-t border-slate-100 bg-slate-50/60 px-6 py-4 sm:flex-row sm:items-center sm:justify-end dark:border-slate-800 dark:bg-slate-900/40">
          {#if missingForEnable}
            <p class="text-xs text-amber-700 sm:mr-auto dark:text-amber-400">
              Isi Server Key dan Client Key dulu, atau matikan channel.
            </p>
          {/if}
          <button type="submit" disabled={portal.isSubmitting || !canSave} class="ui-btn-primary">
            {#if portal.isSubmitting}<Loader2 class="h-4 w-4 animate-spin" />{:else}<Check class="h-4 w-4" />{/if}
            <span>{portal.isSubmitting ? "Menyimpan…" : "Simpan"}</span>
          </button>
        </div>
      {/if}
    </form>

    <!-- Side column -->
    <div class="space-y-6 lg:sticky lg:top-24">
      <!-- Summary -->
      <section class="ui-card p-5">
        <h3 class="text-sm font-semibold text-slate-900 dark:text-white">Ringkasan</h3>
        <dl class="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
          {#each summary as row (row.label)}
            <div class="flex items-start justify-between gap-4 py-2.5">
              <dt class="text-sm text-slate-500 dark:text-slate-400">{row.label}</dt>
              <dd class="min-w-0 text-right">
                <span class="inline-flex items-center gap-1.5 text-sm font-medium text-slate-900 dark:text-white">
                  <span class="h-1.5 w-1.5 shrink-0 rounded-full {toneDot[row.tone]}"></span>
                  {row.value}
                </span>
                {#if row.note}
                  <span class="block text-xs {row.tone === 'bad' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}">{row.note}</span>
                {/if}
              </dd>
            </div>
          {/each}
        </dl>
      </section>

      <!-- Connection test -->
      <section class="ui-card p-5">
        <div class="flex items-start gap-3">
          <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            <PlugZap class="h-4 w-4" />
          </div>
          <div class="min-w-0">
            <h3 class="text-sm font-semibold text-slate-900 dark:text-white">Uji koneksi</h3>
            <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Memeriksa Server Key {m.serverKey?.trim() ? "yang baru diketik" : "yang tersimpan"} ke Midtrans {envName}. Tidak membuat transaksi.
            </p>
          </div>
        </div>
        <button
          type="button"
          onclick={handleTest}
          disabled={isTesting || !hasServerKey || serverKeyWrong}
          class="ui-btn-secondary mt-4 w-full"
        >
          {#if isTesting}<Loader2 class="h-4 w-4 animate-spin" />{:else}<PlugZap class="h-4 w-4" />{/if}
          <span>{isTesting ? "Menguji…" : "Uji Koneksi"}</span>
        </button>
        {#if !hasServerKey}
          <p class="mt-2 text-center text-xs text-slate-400">Isi Server Key dulu untuk menguji.</p>
        {/if}
        {#if testResult}
          <p
            role="status"
            class="mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-xs font-medium
              {testResult.ok
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'
                : 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300'}"
          >
            {#if testResult.ok}<CheckCircle2 class="mt-px h-4 w-4 shrink-0" />{:else}<AlertTriangle class="mt-px h-4 w-4 shrink-0" />{/if}
            <span>{testResult.text}</span>
          </p>
        {/if}
      </section>
    </div>
  </div>
</div>
