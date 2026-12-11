<script lang="ts">
  import PageHeader from '$lib/components/ui/PageHeader.svelte';
  import StatCard from '$lib/components/ui/StatCard.svelte';
  import { apiRequest } from '$lib/api/client';
  import { onMount } from 'svelte';
  import { BarChart3, Clock, CheckCircle2, Zap } from 'lucide-svelte';

  interface AgentSla {
    id: string;
    name: string;
    email: string;
    role: string;
    active?: boolean;
    resolved: number;
    frt: string | null;
    art: string | null;
    csat: string | null;
  }

  interface SlaData {
    overview: {
      totalResolved: number;
      totalActive: number;
      avgFirstResponseTime: string | null;
      avgResolutionTime: string | null;
      frtWithinTargetPct?: number | null;
      frtSamples?: number;
      csatScore: string | null;
    };
    agentPerformance: AgentSla[];
  }

  let slaData = $state<SlaData | null>(null);
  let isLoading = $state(true);
  /** Period in days ('' = all time) */
  let period = $state('30');
  const PERIODS = [
    { value: '7', label: '7 hari' },
    { value: '30', label: '30 hari' },
    { value: '90', label: '90 hari' },
    { value: '', label: 'Semua' },
  ];

  const ROLE_LABEL: Record<string, string> = { ADMINISTRATOR: 'Administrator', SUPERVISOR: 'Supervisor', AGENT: 'Agen' };

  /** Last request wins: switching period quickly must not show an older answer */
  let loadSeq = 0;
  async function loadMetrics() {
    const seq = ++loadSeq;
    isLoading = true;
    const res = await apiRequest<SlaData>(`/analytics/sla${period ? `?days=${period}` : ''}`);
    if (seq !== loadSeq) return;
    isLoading = false;
    if (res.success && res.overview) {
      slaData = res as any;
    }
  }

  onMount(() => {
    loadMetrics();
  });
</script>

<div class="ui-page">
  <PageHeader
    title="Laporan & SLA"
    description="Kecepatan respons pertama (FRT), durasi penyelesaian (ART) dan kepuasan pelanggan (CSAT)."
    icon={BarChart3}
  >
    {#snippet actions()}
      <div class="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 dark:border-slate-800 dark:bg-slate-900" role="group" aria-label="Periode laporan">
        {#each PERIODS as p}
          <button
            type="button"
            onclick={() => { period = p.value; loadMetrics(); }}
            aria-pressed={period === p.value}
            class="rounded-lg px-3 py-1.5 text-xs font-semibold transition {period === p.value ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}"
          >{p.label}</button>
        {/each}
      </div>
    {/snippet}
  </PageHeader>

  <!-- SLA Metric Cards (no placeholder numbers: show "—" until real data exists) -->
  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
    <StatCard label="Respons Pertama (FRT)" value={slaData?.overview.avgFirstResponseTime || '—'} icon={Clock} tone="emerald" hint={slaData?.overview.frtWithinTargetPct != null ? `${slaData.overview.frtWithinTargetPct}% dari ${slaData.overview.frtSamples} chat dibalas di bawah 3 menit` : 'Target di bawah 3 menit · balasan dari CRM'} />
    <StatCard label="Durasi Tiket Selesai" value={slaData?.overview.avgResolutionTime || '—'} icon={Zap} tone="cyan" hint="Rata-rata dari tiket dibuka hingga pesan terakhir, untuk tiket yang diselesaikan" />
    <StatCard label="Tiket Selesai" value={slaData?.overview.totalResolved ?? '—'} icon={CheckCircle2} tone="violet" hint={period ? `Diselesaikan tim dalam ${period} hari terakhir` : 'Semua tiket yang diselesaikan tim'} />
    <StatCard label="Kepuasan Pelanggan (CSAT)" value={slaData?.overview.csatScore || '—'} icon={BarChart3} tone="amber" hint={slaData?.overview.csatScore ? 'Skala 1 – 5' : 'Survei kepuasan belum diaktifkan'} />
  </div>

  <!-- Agent Leaderboard -->
  <div class="ui-card overflow-hidden">
    <div class="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
      <h2 class="text-sm font-semibold text-slate-900 dark:text-white">Performa Tim & Agen</h2>
    </div>

    <div class="overflow-x-auto">
      <table class="ui-table w-full text-left text-slate-700 dark:text-slate-300">
        <thead class="bg-slate-50 dark:bg-slate-950 text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800">
          <tr>
            <th class="py-3 px-4">Nama Anggota</th>
            <th class="py-3 px-4">Peran</th>
            <th class="py-3 px-4">Tiket Selesai</th>
            <th class="py-3 px-4">Respons Pertama</th>
            <th class="py-3 px-4">Durasi Tiket</th>
            <th class="py-3 px-4">CSAT</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
          {#if isLoading}
            <tr><td colspan="6" class="p-6 text-center text-slate-500 dark:text-slate-400">Memuat performa...</td></tr>
          {:else if !slaData?.agentPerformance?.length}
            <tr><td colspan="6" class="p-8 text-center text-slate-500 dark:text-slate-400">Belum ada data performa. Data muncul setelah tim menyelesaikan percakapan.</td></tr>
          {:else if slaData?.agentPerformance}
            {#each slaData.agentPerformance as agent}
              <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                <td class="py-3.5 px-4 font-bold text-slate-900 dark:text-white flex items-center gap-2.5">
                  <div class="w-7 h-7 rounded-full bg-slate-200 dark:bg-slate-700 flex items-center justify-center text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                    {agent.name.charAt(0)}
                  </div>
                  {agent.name}
                  {#if agent.active === false}<span class="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">Nonaktif</span>{/if}
                </td>
                <td class="py-3.5 px-4 text-slate-500 dark:text-slate-400">{ROLE_LABEL[agent.role] || agent.role}</td>
                <td class="py-3.5 px-4 text-slate-900 dark:text-white font-bold">{agent.resolved} tiket</td>
                <td class="py-3.5 px-4 font-semibold {agent.frt ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400'}">{agent.frt ?? '—'}</td>
                <td class="py-3.5 px-4 font-semibold {agent.art ? 'text-cyan-700 dark:text-cyan-400' : 'text-slate-400'}">{agent.art ?? '—'}</td>
                <td class="py-3.5 px-4 font-semibold {agent.csat ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}">{agent.csat ?? '—'}</td>
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </div>
  </div>
</div>
