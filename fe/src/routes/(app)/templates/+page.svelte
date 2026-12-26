<script lang="ts">
  import Alert from '$lib/components/ui/Alert.svelte';
  import PageHeader from '$lib/components/ui/PageHeader.svelte';
  import { apiRequest, getApiBaseUrl } from '$lib/api/client';
  import { authStore } from '$lib/stores/auth.svelte';
  import { onMount } from 'svelte';
  import {
    FileText,
    Plus,
    CheckCircle,
    Clock,
    XCircle,
    Search,
    Trash2,
    X,
    RefreshCw,
    Sparkles,
    Pencil,
    Eye,
    Tag,
    MessageSquare,
    Copy,
    Check,
    Layers,
    BookOpen,
    HelpCircle,
    SlidersHorizontal,
    Send,
    Link,
    Phone,
    ExternalLink,
    Zap
  } from 'lucide-svelte';
  import SendSingleTemplateModal from '$lib/components/templates/SendSingleTemplateModal.svelte';

  interface TemplateComponent {
    type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS';
    format?: string;
    text?: string;
    buttons?: Array<{ type: string; text: string; url?: string; phone_number?: string }>;
    example?: { header_text?: string[]; body_text?: string[][]; header_handle?: string[] };
    add_security_recommendation?: boolean;
    code_expiration_minutes?: number;
  }

  interface TemplateItem {
    id: string;
    name: string;
    category: 'MARKETING' | 'UTILITY' | 'AUTHENTICATION';
    language: string;
    status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED';
    components: TemplateComponent[];
    metaTemplateId?: string;
    createdAt: string;
  }

  interface SamplePreset {
    id: string;
    title: string;
    badge: string;
    name: string;
    category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
    header: string;
    body: string;
    footer: string;
    sampleVariables: Record<string, string>;
  }

  const SAMPLE_PRESETS: SamplePreset[] = [
    {
      id: 'order_conf',
      title: 'Konfirmasi Pesanan',
      badge: 'UTILITY',
      name: 'konfirmasi_pesanan_v1',
      category: 'UTILITY',
      header: 'Konfirmasi Pesanan',
      body: 'Halo {{1}}, terima kasih telah berbelanja di toko kami. Pesanan Anda #{{2}} telah kami konfirmasi sebesar Rp {{3}}. Paket akan segera diproses pengirimannya.',
      footer: 'Layanan WhatsApp Resmi',
      sampleVariables: { '{{1}}': 'Budi Santoso', '{{2}}': 'ORD-9821', '{{3}}': '250.000' }
    },
    {
      id: 'appointment',
      title: 'Pengingat Janji Temu',
      badge: 'UTILITY',
      name: 'pengingat_jadwal_v1',
      category: 'UTILITY',
      header: 'Pengingat Janji Temu',
      body: 'Halo Bapak/Ibu {{1}}, kami mengingatkan jadwal janji temu Anda pada hari {{2}} pukul {{3}} WIB di {{4}}. Mohon konfirmasi jika ada perubahan jadwal.',
      footer: 'Customer Service Support',
      sampleVariables: { '{{1}}': 'dr. Rina Wijaya', '{{2}}': 'Senin, 1 September', '{{3}}': '14:00', '{{4}}': 'Klinik Utama Lt. 2' }
    },
    {
      id: 'invoice',
      title: 'Notifikasi Tagihan',
      badge: 'UTILITY',
      name: 'notifikasi_tagihan_v1',
      category: 'UTILITY',
      header: 'Pemberitahuan Tagihan',
      body: 'Yth. {{1}}, tagihan layanan Anda untuk periode {{2}} sebesar Rp {{3}} telah terbit dan jatuh tempo pada {{4}}. Segera lakukan pembayaran untuk menjaga kelancaran layanan.',
      footer: 'Divisi Billing & Keuangan',
      sampleVariables: { '{{1}}': 'PT Maju Bersama', '{{2}}': 'Agustus 2026', '{{3}}': '1.500.000', '{{4}}': '05 September 2026' }
    },
    {
      id: 'promo',
      title: 'Promo Spesial Diskon',
      badge: 'MARKETING',
      name: 'promo_spesial_member_v1',
      category: 'MARKETING',
      header: '🎉 Promo Spesial Eksklusif!',
      body: 'Hai {{1}}! Dapatkan penawaran istimewa diskon {{2}}% untuk semua produk pilihan dengan kode promo {{3}}. Promo ini berlaku terbatas s/d {{4}}. Klaim sekarang sebelum berakhir!',
      footer: 'Syarat & Ketentuan berlaku',
      sampleVariables: { '{{1}}': 'Rian Pratama', '{{2}}': '30', '{{3}}': 'GAJIAN30', '{{4}}': '31 Agustus 2026' }
    },
    {
      id: 'otp',
      title: 'Verifikasi Kode OTP',
      badge: 'AUTHENTICATION',
      name: 'verifikasi_otp_v1',
      category: 'AUTHENTICATION',
      header: '',
      body: 'Kode verifikasi (OTP) keamanan Anda adalah: {{1}}. Jangan berikan kode ini kepada siapa pun termasuk pihak kami demi keamanan akun Anda. Berlaku {{2}} menit.',
      footer: 'Keamanan Akun WhatsApp',
      sampleVariables: { '{{1}}': '849201', '{{2}}': '5' }
    },
    {
      id: 'survey',
      title: 'Survei Kepuasan CS',
      badge: 'UTILITY',
      name: 'survei_kepuasan_layanan_v1',
      category: 'UTILITY',
      header: 'Survei Kepuasan Pelanggan',
      body: 'Halo {{1}}, terima kasih telah menghubungi layanan kami. Bagaimana kepuasan Anda terhadap bantuan yang diberikan oleh agen {{2}}? Nilai kami dari skala 1-5.',
      footer: 'Tanggapan Anda sangat berharga bagi kami',
      sampleVariables: { '{{1}}': 'Siti Aminah', '{{2}}': 'Andi' }
    }
  ];

  let templateList = $state<TemplateItem[]>([]);
  let isLoading = $state(true);
  let isSyncing = $state(false);
  let isSeeding = $state(false);
  let feedbackMessage = $state<{ text: string; type: 'success' | 'error' } | null>(null);

  // Search & Filter
  let searchQuery = $state('');
  let selectedCategoryFilter = $state<'ALL' | 'UTILITY' | 'MARKETING' | 'AUTHENTICATION'>('ALL');
  let selectedStatusFilter = $state<'ALL' | 'APPROVED' | 'PENDING' | 'REJECTED'>('ALL');

  // Modal State
  let showModal = $state(false);
  let modalMode = $state<'create' | 'edit'>('create');
  let editingId = $state<string | null>(null);
  let isSubmitting = $state(false);

  // Send Single Template Modal State
  let showSendSingleModal = $state(false);
  let singleModalTemplate = $state<TemplateItem | null>(null);

  function openSendSingleModal(tpl: TemplateItem) {
    singleModalTemplate = tpl;
    showSendSingleModal = true;
  }

  // Form Fields
  let formName = $state('');
  let formCategory = $state<'UTILITY' | 'MARKETING' | 'AUTHENTICATION'>('UTILITY');
  let formLanguage = $state('id');
  let formHeaderText = $state('');
  let formBodyText = $state('');
  let formFooterText = $state('');
  type HeaderType = 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'LOCATION';
  const MEDIA_HEADERS: Record<string, { label: string; accept: string; hint: string }> = {
    IMAGE: { label: 'Gambar', accept: '.jpg,.jpeg,.png', hint: 'JPG atau PNG, maksimal 5MB' },
    VIDEO: { label: 'Video', accept: '.mp4', hint: 'MP4, maksimal 16MB' },
    DOCUMENT: { label: 'Dokumen', accept: '.pdf', hint: 'PDF, maksimal 50MB' }
  };
  let formHeaderType = $state<HeaderType>('TEXT');
  let formHeaderSample = $state('');
  let formHeaderMedia = $state<{ url: string; name: string } | null>(null);
  /** Header type whose sample file is already at Meta (kept when no new file is chosen) */
  let existingMediaType = $state<string | null>(null);
  let isUploadingHeader = $state(false);
  // OTP templates: Meta writes the text, only these can be chosen
  let formOtpSecurity = $state(true);
  let formOtpMinutes = $state<number | null>(5);
  let formOtpButton = $state('Salin kode');
  let formError = $state<string | null>(null);
  let editingStatus = $state<TemplateItem['status'] | null>(null);
  let editingDraft = $state(false);
  const isOtp = $derived(formCategory === 'AUTHENTICATION');

  /** Saved only in this app, never submitted to Meta */
  const isDraft = (tpl: TemplateItem) => !/^\d+$/.test(tpl.metaTemplateId || '');
  const headerType = (tpl: TemplateItem) => (tpl.components?.find((c) => c.type === 'HEADER')?.format || '').toUpperCase();

  // Sample variable preview values
  let previewVars = $state<Record<string, string>>({
    '{{1}}': 'Budi Santoso',
    '{{2}}': 'INV-2026-08',
    '{{3}}': '350.000',
    '{{4}}': '1 September 2026'
  });

  // Dynamically detect all {{N}} variables in body text
  const detectedVariables = $derived.by(() => {
    const matches = formBodyText.match(/\{\{(\d+)\}\}/g) || [];
    const unique = Array.from(new Set(matches)).sort((a, b) => {
      const numA = parseInt(a.replace(/\D/g, ''), 10);
      const numB = parseInt(b.replace(/\D/g, ''), 10);
      return numA - numB;
    });
    return unique;
  });

  // Copied indicator
  let copiedId = $state<string | null>(null);

  async function loadTemplates() {
    isLoading = true;
    const res = await apiRequest<{ items: TemplateItem[] }>('/templates');
    isLoading = false;
    if (res.success && res.items) {
      templateList = res.items;
    }
  }

  async function syncFromMeta() {
    isSyncing = true;
    feedbackMessage = null;
    const res = await apiRequest<any>('/templates/sync', { method: 'POST' });
    isSyncing = false;
    if (res.success) {
      feedbackMessage = {
        text: res.message || 'Template berhasil disinkronkan dari Meta Graph API!',
        type: 'success'
      };
      if (res.items) {
        templateList = res.items;
      }
    } else {
      feedbackMessage = {
        text: res.error || 'Gagal menyinkronkan template dari Meta',
        type: 'error'
      };
    }
    setTimeout(() => (feedbackMessage = null), 4500);
  }

  async function seedSampleTemplates() {
    isSeeding = true;
    feedbackMessage = null;
    const res = await apiRequest<any>('/templates/samples', { method: 'POST' });
    isSeeding = false;
    if (res.success) {
      feedbackMessage = {
        text: res.message || 'Berhasil menambahkan sample template pesan siap pakai!',
        type: 'success'
      };
      if (res.items) {
        templateList = res.items;
      }
    } else {
      feedbackMessage = {
        text: res.error || 'Gagal memuat sample template',
        type: 'error'
      };
    }
    setTimeout(() => (feedbackMessage = null), 4500);
  }

  interface TemplateButton {
    type: string;
    text: string;
    url?: string;
    phone_number?: string;
    example?: string;
  }

  const MAX_BUTTONS = 10;
  const KNOWN_BUTTONS = ['URL', 'QUICK_REPLY', 'PHONE_NUMBER', 'COPY_CODE'];
  let formButtons = $state<TemplateButton[]>([]);

  function resetExtraFields() {
    formHeaderType = 'TEXT';
    formHeaderSample = '';
    formHeaderMedia = null;
    existingMediaType = null;
    formOtpSecurity = true;
    formOtpMinutes = 5;
    formOtpButton = 'Salin kode';
    formError = null;
    editingStatus = null;
    editingDraft = false;
  }

  async function uploadHeaderFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    formError = null;
    isUploadingHeader = true;
    try {
      const data = new FormData();
      data.append('file', file);
      const token = authStore.token || localStorage.getItem('wa_crm_token');
      const res = await fetch(`${getApiBaseUrl()}/media/upload`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: data
      });
      const out = await res.json().catch(() => ({}));
      if (res.ok && out.success) {
        formHeaderMedia = { url: out.mediaUrl, name: file.name };
      } else {
        formError = out.error || (res.status === 413 ? 'Ukuran file terlalu besar.' : 'File gagal diunggah.');
      }
    } catch {
      formError = 'File gagal diunggah. Periksa koneksi lalu coba lagi.';
    } finally {
      isUploadingHeader = false;
      input.value = '';
    }
  }

  function addButton() {
    if (formButtons.length >= MAX_BUTTONS) return;
    formButtons = [
      ...formButtons,
      {
        type: 'URL',
        text: 'Kunjungi Website',
        url: 'https://',
      },
    ];
  }

  function removeButton(index: number) {
    formButtons = formButtons.filter((_, i) => i !== index);
  }

  function openCreateModal() {
    modalMode = 'create';
    editingId = null;
    formName = '';
    formCategory = 'UTILITY';
    formLanguage = 'id';
    formHeaderText = '';
    formBodyText = '';
    formFooterText = '';
    formButtons = [];
    resetExtraFields();
    showModal = true;
  }

  function openEditModal(tpl: TemplateItem) {
    modalMode = 'edit';
    editingId = tpl.id;
    formName = tpl.name;
    formCategory = tpl.category;
    formLanguage = tpl.language || 'id';
    
    // Extract components
    const headerComp = tpl.components?.find((c) => c.type === 'HEADER');
    const bodyComp = tpl.components?.find((c) => c.type === 'BODY');
    const footerComp = tpl.components?.find((c) => c.type === 'FOOTER');
    const btnComp = tpl.components?.find((c) => c.type === 'BUTTONS');

    formHeaderText = headerComp?.text || '';
    formBodyText = bodyComp?.text || '';
    formFooterText = footerComp?.text || '';
    // Copy: typing in the form must not change the card behind it
    formButtons = ((btnComp?.buttons as any[]) || []).map((b) => ({
      ...b,
      example: Array.isArray(b.example) ? b.example[0] : b.example
    }));

    resetExtraFields();
    editingStatus = tpl.status;
    editingDraft = isDraft(tpl);
    formHeaderType = (headerComp?.format?.toUpperCase() as HeaderType) || 'TEXT';
    formHeaderSample = headerComp?.example?.header_text?.[0] || '';
    existingMediaType = !editingDraft && MEDIA_HEADERS[formHeaderType] ? formHeaderType : null;
    (bodyComp?.example?.body_text?.[0] || []).forEach((value, i) => (previewVars[`{{${i + 1}}}`] = value));
    if (tpl.category === 'AUTHENTICATION') {
      formOtpSecurity = bodyComp?.add_security_recommendation !== false;
      formOtpMinutes = footerComp?.code_expiration_minutes ?? (editingDraft ? 5 : null);
      formOtpButton = btnComp?.buttons?.[0]?.text || 'Salin kode';
    }

    showModal = true;
  }

  function applyPreset(preset: SamplePreset) {
    if (modalMode === 'create') {
      formName = preset.name;
    }
    formCategory = preset.category;
    formHeaderType = 'TEXT';
    formHeaderText = preset.header;
    formBodyText = preset.body;
    formFooterText = preset.footer;
    formButtons = [];
    previewVars = { ...previewVars, ...preset.sampleVariables };
  }

  function insertVariable() {
    const matches = formBodyText.match(/\{\{(\d+)\}\}/g) || [];
    const existingNums = matches.map((m) => parseInt(m.replace(/\D/g, ''), 10));
    const nextNum = existingNums.length > 0 ? Math.max(...existingNums) + 1 : 1;
    formBodyText = formBodyText + ` {{${nextNum}}}`;
    if (!previewVars[`{{${nextNum}}}`]) {
      previewVars[`{{${nextNum}}}`] = `Parameter ${nextNum}`;
    }
  }

  async function handleSaveTemplate(e: Event) {
    e.preventDefault();
    formError = null;
    if (!isOtp && !formBodyText.trim()) return;
    if (modalMode === 'create' && !formName.trim()) return;
    const needsFile = !isOtp && !!MEDIA_HEADERS[formHeaderType];
    if (needsFile && !formHeaderMedia && existingMediaType !== formHeaderType) {
      formError = 'Pilih file contoh untuk header terlebih dahulu.';
      return;
    }

    isSubmitting = true;

    // Assemble components
    const components: any[] = [];
    if (isOtp) {
      components.push({ type: 'BODY', add_security_recommendation: formOtpSecurity });
      if (formOtpMinutes) components.push({ type: 'FOOTER', code_expiration_minutes: Number(formOtpMinutes) });
      components.push({ type: 'BUTTONS', buttons: [{ type: 'OTP', text: formOtpButton.trim() }] });
    } else {
    if (formHeaderType === 'TEXT') {
      if (formHeaderText.trim()) {
        components.push({
          type: 'HEADER',
          format: 'TEXT',
          text: formHeaderText.trim(),
          example: { header_text: [formHeaderSample.trim()] }
        });
      }
    } else {
      components.push({ type: 'HEADER', format: formHeaderType, mediaUrl: formHeaderMedia?.url });
    }
    components.push({
      type: 'BODY',
      text: formBodyText.trim(),
      example: { body_text: [detectedVariables.map((v) => previewVars[v] || '')] }
    });
    if (formFooterText.trim()) {
      components.push({
        type: 'FOOTER',
        text: formFooterText.trim()
      });
    }
    if (formButtons.length > 0) {
      components.push({
        type: 'BUTTONS',
        // The server checks the values and tells the user what is wrong
        buttons: formButtons.map((b) => {
          if (!KNOWN_BUTTONS.includes(b.type)) return $state.snapshot(b);
          const btnObj: any = { type: b.type, text: (b.text || '').trim() };
          if (b.type === 'URL') {
            btnObj.url = (b.url || '').trim();
            btnObj.example = b.example;
          } else if (b.type === 'PHONE_NUMBER') {
            btnObj.phone_number = (b.phone_number || '').trim();
          } else if (b.type === 'COPY_CODE') {
            btnObj.example = (b.example || '').trim();
          }
          return btnObj;
        }),
      });
    }
    }

    if (modalMode === 'create') {
      const res = await apiRequest('/templates', {
        method: 'POST',
        body: JSON.stringify({
          name: formName.trim().toLowerCase().replace(/\s+/g, '_'),
          category: formCategory,
          language: formLanguage,
          components
        })
      });
      isSubmitting = false;

      if (res.success) {
        showModal = false;
        feedbackMessage = {
          text: `Template "${formName}" berhasil diajukan ke Meta. Statusnya berubah setelah ditinjau.`,
          type: 'success'
        };
        setTimeout(() => (feedbackMessage = null), 4000);
        loadTemplates();
      } else {
        // Shown inside the dialog: the page banner is hidden behind it
        formError = res.error || 'Gagal membuat template';
      }
    } else if (modalMode === 'edit' && editingId) {
      const res = await apiRequest(`/templates/${editingId}`, {
        method: 'PUT',
        body: JSON.stringify({
          category: formCategory,
          language: formLanguage,
          components
        })
      });
      isSubmitting = false;

      if (res.success) {
        showModal = false;
        feedbackMessage = {
          text: `Perubahan template "${formName}" diterima Meta. Template mungkin ditinjau ulang sebelum bisa dipakai.`,
          type: 'success'
        };
        setTimeout(() => (feedbackMessage = null), 4000);
        loadTemplates();
      } else {
        // Shown inside the dialog: the page banner is hidden behind it
        formError = res.error || 'Gagal memperbarui template';
      }
    }
  }

  async function deleteTemplate(id: string, name: string) {
    if (!confirm(`Apakah Anda yakin ingin menghapus template "${name}"?`)) return;
    const res = await apiRequest(`/templates/${id}`, { method: 'DELETE' });
    if (res.success) {
      templateList = templateList.filter((t) => t.id !== id);
      feedbackMessage = {
        text: `Template "${name}" berhasil dihapus.`,
        type: 'success'
      };
      setTimeout(() => (feedbackMessage = null), 4000);
    } else {
      feedbackMessage = {
        text: res.error || 'Gagal menghapus template',
        type: 'error'
      };
      setTimeout(() => (feedbackMessage = null), 4000);
    }
  }

  function copyToClipboard(text: string, id: string) {
    navigator.clipboard.writeText(text);
    copiedId = id;
    setTimeout(() => (copiedId = null), 2000);
  }

  // Render preview text with variables replaced or highlighted
  function renderPreview(text: string, isDynamic = false) {
    if (!text) return '';
    let result = text;
    if (isDynamic) {
      for (const [key, val] of Object.entries(previewVars)) {
        result = result.replaceAll(key, val);
      }
    }
    return result;
  }

  // Filtered Templates
  const filteredTemplates = $derived(
    templateList.filter((tpl) => {
      // Category filter
      if (selectedCategoryFilter !== 'ALL' && tpl.category !== selectedCategoryFilter) {
        return false;
      }
      // Status filter
      if (selectedStatusFilter !== 'ALL' && tpl.status !== selectedStatusFilter) {
        return false;
      }
      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const nameMatch = tpl.name.toLowerCase().includes(q);
        const bodyMatch = tpl.components?.some((c) => c.text?.toLowerCase().includes(q));
        return nameMatch || bodyMatch;
      }
      return true;
    })
  );

  onMount(() => {
    loadTemplates();
  });
</script>

<div class="ui-page">
  <PageHeader
    title="Template WhatsApp"
    description="Template pesan resmi yang disetujui Meta, dipakai untuk broadcast dan memulai percakapan di luar jendela 24 jam."
    icon={FileText}
  >
    {#snippet meta()}
      <span class="ui-pill border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300">
        <Sparkles class="h-3 w-3" /> Meta WABA
      </span>
      <span class="text-xs text-slate-500 dark:text-slate-400">{templateList.length} template terdaftar</span>
    {/snippet}
    {#snippet actions()}
      {#if authStore.role !== 'AGENT'}
        <button
          onclick={seedSampleTemplates}
          disabled={isSeeding}
          class="ui-btn-ghost"
          title="Tambahkan koleksi template contoh (konfirmasi, tagihan, jadwal, promo, OTP)"
        >
          <BookOpen class="h-4 w-4 {isSeeding ? 'animate-spin' : ''}" />
          {isSeeding ? 'Memuat contoh...' : 'Muat Contoh'}
        </button>
        <button
          onclick={syncFromMeta}
          disabled={isSyncing}
          class="ui-btn-secondary"
          title="Sinkronkan template langsung dari Meta WhatsApp Business Account"
        >
          <RefreshCw class="h-4 w-4 {isSyncing ? 'animate-spin' : ''}" />
          {isSyncing ? 'Menyinkronkan...' : 'Sinkronkan dari Meta'}
        </button>
        <button onclick={openCreateModal} class="ui-btn-primary">
          <Plus class="h-4 w-4" />
          Buat Template
        </button>
      {/if}
    {/snippet}
  </PageHeader>

  <!-- Notification Banner -->
  {#if feedbackMessage}
    <Alert
      tone={feedbackMessage.type === 'success' ? 'success' : 'error'}
      message={feedbackMessage.text}
      ondismiss={() => (feedbackMessage = null)}
    />
  {/if}

  <!-- Filters & Search Toolbar -->
  <div class="ui-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
    <!-- Search Box -->
    <div class="relative flex-1 max-w-md">
      <Search class="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        type="text"
        bind:value={searchQuery}
        placeholder="Cari nama template atau isi pesan..."
        class="ui-input pl-9 pr-9"
      />
      {#if searchQuery}
        <button onclick={() => (searchQuery = '')} class="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer">
          <X class="w-3.5 h-3.5" />
        </button>
      {/if}
    </div>

    <!-- Category & Status Tabs -->
    <div class="flex flex-wrap items-center gap-2">
      <!-- Category Tabs -->
      <div class="flex items-center bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold">
        <button
          onclick={() => (selectedCategoryFilter = 'ALL')}
          class="px-2.5 py-1 rounded-lg transition cursor-pointer {selectedCategoryFilter === 'ALL'
            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}"
        >
          Semua
        </button>
        <button
          onclick={() => (selectedCategoryFilter = 'UTILITY')}
          class="px-2.5 py-1 rounded-lg transition cursor-pointer {selectedCategoryFilter === 'UTILITY'
            ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}"
        >
          Utility
        </button>
        <button
          onclick={() => (selectedCategoryFilter = 'MARKETING')}
          class="px-2.5 py-1 rounded-lg transition cursor-pointer {selectedCategoryFilter === 'MARKETING'
            ? 'bg-white dark:bg-slate-800 text-purple-600 dark:text-purple-400 shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}"
        >
          Marketing
        </button>
        <button
          onclick={() => (selectedCategoryFilter = 'AUTHENTICATION')}
          class="px-2.5 py-1 rounded-lg transition cursor-pointer {selectedCategoryFilter === 'AUTHENTICATION'
            ? 'bg-white dark:bg-slate-800 text-amber-600 dark:text-amber-400 shadow-xs'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}"
        >
          OTP
        </button>
      </div>

      <!-- Status Filter -->
      <select
        bind:value={selectedStatusFilter}
        class="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 focus:outline-none focus:border-emerald-500"
      >
        <option value="ALL">Semua Status</option>
        <option value="APPROVED">Disetujui (Approved)</option>
        <option value="PENDING">Menunggu (Pending)</option>
        <option value="REJECTED">Ditolak (Rejected)</option>
      </select>
    </div>
  </div>

  <!-- Templates Grid -->
  {#if isLoading}
    <div class="py-16 text-center text-xs text-slate-500 dark:text-slate-400 flex flex-col items-center justify-center gap-2">
      <RefreshCw class="w-6 h-6 animate-spin text-emerald-500" />
      <span>Memuat daftar template...</span>
    </div>
  {:else if filteredTemplates.length === 0}
    <div class="p-12 text-center bg-white dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
      <div class="w-12 h-12 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
        <FileText class="w-6 h-6" />
      </div>
      <div>
        <h3 class="text-sm font-bold text-slate-800 dark:text-slate-200">
          {searchQuery ? 'Tidak ada template yang cocok' : 'Belum Ada Template WhatsApp'}
        </h3>
        <p class="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
          {searchQuery
            ? 'Coba gunakan kata kunci pencarian lain atau reset filter kategori.'
            : 'Buat template pesan kustom atau muat contoh sebagai draf, lalu ajukan ke Meta.'}
        </p>
      </div>

      {#if !searchQuery && authStore.role !== 'AGENT'}
        <div class="pt-2 flex items-center justify-center gap-2">
          <button
            onclick={seedSampleTemplates}
            class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Sparkles class="w-3.5 h-3.5" />
            <span>Muat Contoh Template Siap Pakai</span>
          </button>
          <button
            onclick={openCreateModal}
            class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus class="w-3.5 h-3.5" />
            <span>Buat Template Baru</span>
          </button>
        </div>
      {/if}
    </div>
  {:else}
    <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
      {#each filteredTemplates as tpl (tpl.id)}
        {@const header = tpl.components?.find((c) => c.type === 'HEADER')?.text}
        {@const body = tpl.components?.find((c) => c.type === 'BODY')?.text || ''}
        {@const mediaHeader = MEDIA_HEADERS[headerType(tpl)]?.label || (headerType(tpl) === 'LOCATION' ? 'Lokasi' : '')}
        {@const draft = isDraft(tpl)}
        {@const footer = tpl.components?.find((c) => c.type === 'FOOTER')?.text}

        <div class="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/80 rounded-2xl p-5 flex flex-col justify-between space-y-4 hover:border-slate-300 dark:hover:border-slate-700 transition shadow-sm group">
          <div class="space-y-3">
            <!-- Card Header -->
            <div class="flex items-start justify-between gap-2">
              <div class="space-y-1">
                <div class="flex items-center gap-1.5 flex-wrap">
                  <h4 class="text-xs font-bold text-slate-900 dark:text-white font-mono">{tpl.name}</h4>
                  <button
                    onclick={() => copyToClipboard(tpl.name, `name-${tpl.id}`)}
                    class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer p-0.5"
                    title="Salin nama template"
                  >
                    {#if copiedId === `name-${tpl.id}`}
                      <Check class="w-3 h-3 text-emerald-500" />
                    {:else}
                      <Copy class="w-3 h-3" />
                    {/if}
                  </button>
                </div>
                
                <div class="flex items-center gap-1.5 flex-wrap">
                  <!-- Category Pill -->
                  <span
                    class="px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wider uppercase {tpl.category === 'UTILITY'
                      ? 'bg-blue-50 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                      : tpl.category === 'MARKETING'
                        ? 'bg-purple-50 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800'
                        : 'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'}"
                  >
                    {tpl.category}
                  </span>

                  <!-- Language Pill -->
                  <span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 uppercase">
                    {tpl.language || 'id'}
                  </span>
                </div>
              </div>

              <!-- Status Pill -->
              {#if draft}
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shrink-0" title="Belum diajukan ke Meta, belum bisa dikirim">
                  <Pencil class="w-3 h-3" /> Draf
                </span>
              {:else if tpl.status === 'APPROVED'}
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">
                  <CheckCircle class="w-3 h-3 text-emerald-600 dark:text-emerald-400" /> Disetujui
                </span>
              {:else if tpl.status === 'PENDING'}
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0">
                  <Clock class="w-3 h-3 text-amber-600 dark:text-amber-400" /> Menunggu
                </span>
              {:else if tpl.status === 'PAUSED'}
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0">
                  <Clock class="w-3 h-3" /> Dijeda Meta
                </span>
              {:else}
                <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 dark:bg-rose-950 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800 shrink-0">
                  <XCircle class="w-3 h-3 text-rose-600 dark:text-rose-400" /> Ditolak
                </span>
              {/if}
            </div>

            <!-- WhatsApp Message Chat Bubble Box -->
            <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-300 font-sans space-y-2 relative">
              {#if mediaHeader}
                <div class="rounded-lg bg-slate-200/70 dark:bg-slate-800 py-3 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400">Header {mediaHeader}</div>
              {/if}
              {#if header}
                <div class="font-bold text-slate-900 dark:text-white border-b border-slate-200/70 dark:border-slate-800/70 pb-1.5 text-xs">
                  {header}
                </div>
              {/if}

              <div class="leading-relaxed whitespace-pre-wrap">
                {body}
              </div>

              {#if footer}
                <div class="text-[10px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/50 dark:border-slate-800/50">
                  {footer}
                </div>
              {/if}
            </div>
          </div>

          <!-- Card Footer Actions -->
          <div class="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>Dibuat: {new Date(tpl.createdAt).toLocaleDateString('id-ID')}</span>

            <div class="flex items-center gap-1.5">
              {#if tpl.status === 'APPROVED' && !draft}
                <button
                  onclick={() => openSendSingleModal(tpl)}
                  class="py-1 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white font-bold text-[11px] flex items-center gap-1 shadow-xs transition cursor-pointer"
                  title="Kirim pesan template ini ke nomor WhatsApp tertentu tanpa broadcast"
                >
                  <Zap class="w-3.5 h-3.5 fill-current" />
                  <span>Kirim Instan</span>
                </button>
              {/if}

              {#if authStore.role !== 'AGENT'}
                <!-- Edit Button -->
                <button
                  onclick={() => openEditModal(tpl)}
                  class="p-1.5 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 transition cursor-pointer"
                  title={draft ? 'Lengkapi dan ajukan ke Meta' : tpl.status === 'PENDING' ? 'Masih ditinjau Meta' : 'Ubah template pesan'}
                >
                  <Pencil class="w-3.5 h-3.5" />
                </button>

                <!-- Delete Button -->
                <button
                  onclick={() => deleteTemplate(tpl.id, tpl.name)}
                  class="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition cursor-pointer"
                  title="Hapus template"
                >
                  <Trash2 class="w-3.5 h-3.5" />
                </button>
              {/if}
            </div>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>

<!-- Modal Kirim Single Template -->
<SendSingleTemplateModal
  bind:isOpen={showSendSingleModal}
  templates={templateList}
  initialTemplate={singleModalTemplate}
  onClose={() => {
    showSendSingleModal = false;
  }}
  onSuccess={() => {
    feedbackMessage = {
      text: 'Pesan template berhasil terkirim!',
      type: 'success'
    };
    setTimeout(() => (feedbackMessage = null), 4500);
  }}
/>

<!-- Modal Create / Edit Template -->
{#if showModal}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 bg-slate-950/75 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-6 overflow-hidden"
    onclick={(e) => { if (e.target === e.currentTarget) showModal = false; }}
  >
    <div class="bg-white dark:bg-slate-900 w-full max-w-4xl max-h-[92vh] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col">
      <!-- Modal Header (Sticky Top) -->
      <div class="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950 shrink-0 sticky top-0 z-10">
        <div class="flex items-center gap-2.5">
          <div class="p-2 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            {#if modalMode === 'create'}
              <Plus class="w-5 h-5" />
            {:else}
              <Pencil class="w-5 h-5" />
            {/if}
          </div>
          <div>
            <h3 class="text-base font-bold text-slate-900 dark:text-white">
              {modalMode === 'create' ? 'Buat Template Pesan Baru' : `Ubah Template: ${formName}`}
            </h3>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              {modalMode === 'create'
                ? 'Daftarkan template WhatsApp resmi dengan format dan variabel dinamis'
                : 'Perbarui isi pesan, kategori, dan struktur komponen template'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onclick={() => (showModal = false)}
          class="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700 transition cursor-pointer"
          title="Tutup Jendela"
        >
          <X class="w-5 h-5" />
        </button>
      </div>

      <!-- Quick Sample Presets (Available on Create Mode) -->
      {#if modalMode === 'create'}
        <div class="px-6 py-3 bg-indigo-50/60 dark:bg-indigo-950/30 border-b border-indigo-100 dark:border-indigo-900/50 shrink-0">
          <div class="flex items-center justify-between gap-2 mb-2">
            <span class="text-xs font-bold text-indigo-900 dark:text-indigo-300 flex items-center gap-1.5">
              <Sparkles class="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
              Pilih dari Contoh Template Standar:
            </span>
            <span class="text-[10px] text-indigo-600 dark:text-indigo-400">Klik salah satu untuk otomatis mengisi</span>
          </div>

          <div class="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
            {#each SAMPLE_PRESETS as preset}
              <button
                type="button"
                onclick={() => applyPreset(preset)}
                class="px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-900/40 border border-indigo-200 dark:border-indigo-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 shrink-0 flex items-center gap-1.5 transition shadow-2xs cursor-pointer"
              >
                <span class="w-1.5 h-1.5 rounded-full {preset.badge === 'UTILITY' ? 'bg-blue-500' : preset.badge === 'MARKETING' ? 'bg-purple-500' : 'bg-amber-500'}"></span>
                <span>{preset.title}</span>
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Modal Body (Form & Live WhatsApp Preview) -->
      <form onsubmit={handleSaveTemplate} class="flex flex-col flex-1 overflow-hidden">
        <div class="p-6 overflow-y-auto flex-1 max-h-[calc(92vh-160px)]">
          <div class="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <!-- Form Input Fields (Left 7 Cols) -->
            <div class="lg:col-span-7 space-y-4">
              <!-- Template Name & Language -->
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div class="sm:col-span-2">
                  <label for="f_name" class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Nama Template {modalMode === 'edit' ? '(Terkunci)' : '(Huruf kecil & underscore)'}
                  </label>
                  <input
                    id="f_name"
                    type="text"
                    bind:value={formName}
                    disabled={modalMode === 'edit'}
                    placeholder="e.g. konfirmasi_pesanan_v1"
                    class="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white font-mono focus:outline-none focus:border-emerald-500 disabled:opacity-60 disabled:cursor-not-allowed"
                    required
                  />
                </div>

                <div>
                  <label for="f_lang" class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Bahasa</label>
                  <select
                    id="f_lang"
                    bind:value={formLanguage}
                    disabled={modalMode === 'edit' && !editingDraft}
                    class="disabled:opacity-60 w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="id">Indonesia (id)</option>
                    <option value="en_US">English (en_US)</option>
                    {#if !['id', 'en_US'].includes(formLanguage)}<option value={formLanguage}>{formLanguage}</option>{/if}
                  </select>
                </div>
              </div>

              <!-- Meta Category -->
              <div>
                <label for="f_cat" class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Kategori Meta</label>
                <select
                  id="f_cat"
                  bind:value={formCategory}
                  disabled={modalMode === 'edit' && !editingDraft && editingStatus === 'APPROVED'}
                  class="disabled:opacity-60 w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                >
                  <option value="UTILITY">UTILITY — Transaksi, Resi, Konfirmasi, Janji Temu</option>
                  <option value="MARKETING">MARKETING — Promosi, Penawaran Diskon, Produk Baru</option>
                  <option value="AUTHENTICATION">AUTHENTICATION — Kode OTP, Verifikasi Keamanan Akun</option>
                </select>
              </div>

              {#if modalMode === 'edit' && !editingDraft}
                <p class="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                  Meta membatasi edit template yang sudah disetujui: 1 kali per 24 jam dan 10 kali per 30 hari. Nama dan bahasa tidak bisa diubah.
                </p>
              {/if}

              {#if isOtp}
              <!-- OTP: fixed text by Meta -->
              <div class="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
                <p class="text-[11px] text-slate-500 dark:text-slate-400">Isi pesan OTP ditentukan oleh Meta dan tidak bisa ditulis sendiri. Anda hanya mengatur pilihan berikut.</p>
                <label class="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input type="checkbox" bind:checked={formOtpSecurity} />
                  Tambahkan peringatan agar kode tidak dibagikan
                </label>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label for="f_otp_min" class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Berlaku (menit, opsional)</label>
                    <input id="f_otp_min" type="number" min="1" max="90" bind:value={formOtpMinutes} class="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60" />
                  </div>
                  <div>
                    <label for="f_otp_btn" class="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">Teks tombol</label>
                    <input id="f_otp_btn" type="text" maxlength="40" bind:value={formOtpButton} class="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60" />
                  </div>
                </div>
              </div>
              {:else}
              <!-- Header (Optional) -->
              <div class="space-y-2">
                <label for="f_hdr_type" class="block text-xs font-bold text-slate-700 dark:text-slate-300">Header (Opsional)</label>
                <select id="f_hdr_type" bind:value={formHeaderType} onchange={() => (formHeaderMedia = null)} class="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60">
                  <option value="TEXT">Teks / tanpa header</option>
                  <option value="IMAGE">Gambar</option>
                  <option value="VIDEO">Video</option>
                  <option value="DOCUMENT">Dokumen (PDF)</option>
                  {#if formHeaderType === 'LOCATION'}<option value="LOCATION">Lokasi</option>{/if}
                </select>
                {#if formHeaderType === 'TEXT'}
                  <input
                    id="f_hdr"
                    type="text"
                    maxlength="60"
                    aria-label="Teks header"
                    bind:value={formHeaderText}
                    placeholder="Contoh: Konfirmasi Pesanan"
                    class="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                  />
                  {#if formHeaderText.includes('{{1}}')}
                    <input type="text" aria-label="Contoh isi variabel header" bind:value={formHeaderSample} placeholder="Contoh isi variabel header" class="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60" />
                  {/if}
                {:else if MEDIA_HEADERS[formHeaderType]}
                  <input
                    type="file"
                    aria-label="File contoh header"
                    accept={MEDIA_HEADERS[formHeaderType].accept}
                    onchange={uploadHeaderFile}
                    disabled={isUploadingHeader}
                    class="block w-full text-xs text-slate-600 dark:text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-indigo-700"
                  />
                  <p class="text-[11px] text-slate-500 dark:text-slate-400">
                    {#if isUploadingHeader}
                      Mengunggah file...
                    {:else if formHeaderMedia}
                      File contoh: {formHeaderMedia.name}
                    {:else if existingMediaType === formHeaderType}
                      File yang sekarang tetap dipakai kalau Anda tidak memilih file baru.
                    {:else}
                      Pilih file contoh untuk ditinjau Meta. {MEDIA_HEADERS[formHeaderType].hint}.
                    {/if}
                  </p>
                {/if}
              </div>

              <!-- Body Message Text (Required) -->
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <label for="f_body" class="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Isi Pesan / Body Text (Wajib)
                  </label>
                  <div class="flex items-center gap-2">
                    <span class="text-[10px] text-slate-400 font-mono">
                      Gunakan &#123;&#123;1&#125;&#125;, &#123;&#123;2&#125;&#125;, dst.
                    </span>
                    <button
                      type="button"
                      onclick={insertVariable}
                      class="px-2 py-0.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/80 hover:bg-emerald-100 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[10px] font-mono font-bold transition flex items-center gap-1 cursor-pointer"
                      title="Sisipkan variabel baru ke dalam teks pesan"
                    >
                      <Plus class="w-3 h-3" />
                      <span>+ Sisipkan Variabel</span>
                    </button>
                  </div>
                </div>
                <textarea
                  id="f_body"
                  rows="5"
                  maxlength="1024"
                  bind:value={formBodyText}
                  placeholder="Halo &#123;&#123;1&#125;&#125;, pesanan #&#123;&#123;2&#125;&#125; Anda sebesar Rp &#123;&#123;3&#125;&#125; telah kami terima."
                  class="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500 leading-relaxed font-sans"
                  required
                ></textarea>
              </div>

              <!-- Footer Text (Optional) -->
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label for="f_ftr" class="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Footer / Catatan Kaki (Opsional)
                  </label>
                  <span class="text-[10px] text-slate-400">Teks kecil di bagian bawah</span>
                </div>
                <input
                  id="f_ftr"
                  type="text"
                  maxlength="60"
                  bind:value={formFooterText}
                  placeholder="e.g. Layanan Pelanggan Resmi WhatsApp"
                  class="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <!-- Buttons Component Section (Optional) -->
              <div class="space-y-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <div class="flex items-center justify-between">
                  <div>
                    <span class="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Link class="w-3.5 h-3.5 text-indigo-500" />
                      Tombol Interaktif (Maksimal {MAX_BUTTONS} Tombol)
                    </span>
                    <p class="text-[10px] text-slate-400">Tambahkan tombol URL website, balasan cepat, atau panggilan telepon</p>
                  </div>
                  {#if formButtons.length < MAX_BUTTONS}
                    <button
                      type="button"
                      onclick={addButton}
                      class="py-1 px-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold flex items-center gap-1 hover:bg-indigo-100 dark:hover:bg-indigo-900 transition cursor-pointer"
                    >
                      <Plus class="w-3 h-3" />
                      <span>+ Tambah Tombol</span>
                    </button>
                  {/if}
                </div>

                {#if formButtons.length > 0}
                  <div class="space-y-2.5">
                    {#each formButtons as btn, idx}
                      <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                          <span class="text-[11px] font-bold text-slate-700 dark:text-slate-300 font-mono">
                            Tombol #{idx + 1}
                          </span>
                          <button
                            type="button"
                            onclick={() => removeButton(idx)}
                            class="text-rose-500 hover:text-rose-700 p-1 text-xs font-bold transition cursor-pointer"
                            title="Hapus Tombol"
                          >
                            <Trash2 class="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div>
                            <label for={`btn_type_${idx}`} class="block text-[10px] text-slate-500 mb-0.5">Tipe Tombol</label>
                            <select
                              id={`btn_type_${idx}`}
                              bind:value={btn.type}
                              class="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                            >
                              <option value="URL">Tautan Website (URL)</option>
                              <option value="QUICK_REPLY">Balasan Cepat (Quick Reply)</option>
                              <option value="PHONE_NUMBER">Nomor Telepon (Call)</option>
                              <option value="COPY_CODE">Salin Kode Promo (Copy Code)</option>
                              {#if !KNOWN_BUTTONS.includes(btn.type)}<option value={btn.type}>{btn.type}</option>{/if}
                            </select>
                          </div>

                          <div>
                            <label for={`btn_text_${idx}`} class="block text-[10px] text-slate-500 mb-0.5">Teks Label Tombol</label>
                            <input
                              id={`btn_text_${idx}`}
                              type="text"
                              bind:value={btn.text}
                              placeholder={btn.type === 'COPY_CODE' ? 'Ditentukan oleh Meta' : 'Contoh: Kunjungi Website'}
                              disabled={btn.type === 'COPY_CODE'}
                              maxlength="40"
                              class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                              required
                            />
                          </div>

                          {#if btn.type === 'URL'}
                            <div>
                              <label for={`btn_url_${idx}`} class="block text-[10px] text-slate-500 mb-0.5">URL Target</label>
                              <input
                                id={`btn_url_${idx}`}
                                type="text"
                                bind:value={btn.url}
                                placeholder="https://toko.com/inv/&#123;&#123;1&#125;&#125;"
                                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white"
                                required
                              />
                            </div>
                          {:else if btn.type === 'PHONE_NUMBER'}
                            <div>
                              <label for={`btn_phone_${idx}`} class="block text-[10px] text-slate-500 mb-0.5">Nomor (+62...)</label>
                              <input
                                id={`btn_phone_${idx}`}
                                type="text"
                                bind:value={btn.phone_number}
                                placeholder="+628123456789"
                                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white"
                                required
                              />
                            </div>
                          {:else if btn.type === 'COPY_CODE'}
                            <div>
                              <label for={`btn_code_${idx}`} class="block text-[10px] text-slate-500 mb-0.5">Contoh Kode Voucher</label>
                              <input
                                id={`btn_code_${idx}`}
                                type="text"
                                bind:value={btn.example}
                                placeholder="Contoh: DISKON30"
                                maxlength="20"
                                required
                                class="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white"
                              />
                            </div>
                          {/if}
                        </div>
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
              {/if}
            </div>

            <!-- Live WhatsApp Preview (Right 5 Cols) -->
            <div class="lg:col-span-5 flex flex-col justify-between space-y-4">
              <div>
                <div class="flex items-center justify-between mb-2">
                  <span class="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Eye class="w-3.5 h-3.5 text-emerald-500" />
                    Pratinjau Pesan WhatsApp
                  </span>
                  <span class="text-[10px] font-mono text-slate-400">Live Preview</span>
                </div>

                <!-- WhatsApp Chat Phone Mockup Card -->
                <div class="rounded-2xl bg-[#0b141a] dark:bg-slate-950 border border-slate-800 p-4 shadow-inner min-h-[260px] flex flex-col justify-between">
                  <!-- Chat Bubble -->
                  <div class="bg-[#202c33] text-[#e9edef] rounded-2xl rounded-tl-xs p-3.5 text-xs shadow-md space-y-2 border border-slate-700/50">
                    {#if !isOtp && formHeaderType !== 'TEXT'}
                      <div class="rounded-lg bg-slate-700/60 py-6 text-center text-slate-300">{MEDIA_HEADERS[formHeaderType]?.label || 'Lokasi'}</div>
                    {/if}
                    {#if !isOtp && formHeaderType === 'TEXT' && formHeaderText}
                      <div class="font-bold text-white text-xs border-b border-slate-700 pb-1.5">
                        {formHeaderText.replaceAll('{{1}}', formHeaderSample || '{{1}}')}
                      </div>
                    {/if}

                    <div class="leading-relaxed whitespace-pre-wrap font-sans text-xs">
                      {#if isOtp}
                        <b>123456</b> adalah kode verifikasi Anda.{formOtpSecurity ? ' Demi keamanan, jangan bagikan kode ini.' : ''}
                      {:else if formBodyText}
                        {renderPreview(formBodyText, true)}
                      {:else}
                        <span class="text-slate-500 italic">Isi template akan muncul di sini...</span>
                      {/if}
                    </div>

                    {#if isOtp && formOtpMinutes}
                      <div class="text-[10px] text-slate-400 pt-1">Kode berlaku {formOtpMinutes} menit.</div>
                    {:else if !isOtp && formFooterText}
                      <div class="text-[10px] text-slate-400 pt-1 border-t border-slate-700/60">
                        {formFooterText}
                      </div>
                    {/if}

                    <div class="flex items-center justify-end gap-1 text-[9px] text-slate-400 pt-0.5">
                      <span>10:30</span>
                      <span class="text-[#53bdeb]">✓✓</span>
                    </div>

                    <!-- Interactive Buttons in Preview Bubble -->
                    {#if isOtp}
                      <div class="pt-2 border-t border-slate-700/60 text-center font-bold text-[#53bdeb]">{formOtpButton || 'Salin kode'}</div>
                    {:else if formButtons.length > 0}
                      <div class="pt-2 border-t border-slate-700/60 space-y-1.5">
                        {#each formButtons as btn}
                          <div class="py-1.5 px-3 rounded-lg bg-[#2a3942] hover:bg-[#32444f] text-[#53bdeb] text-xs font-bold text-center flex items-center justify-center gap-1.5 transition">
                            {#if btn.type === 'URL'}
                              <ExternalLink class="w-3.5 h-3.5" />
                            {:else if btn.type === 'PHONE_NUMBER'}
                              <Phone class="w-3.5 h-3.5" />
                            {:else if btn.type === 'COPY_CODE'}
                              <Copy class="w-3.5 h-3.5" />
                            {:else}
                              <MessageSquare class="w-3.5 h-3.5" />
                            {/if}
                            <span>{btn.type === 'COPY_CODE' ? 'Salin kode' : btn.text || 'Tombol Aksi'}</span>
                          </div>
                        {/each}
                      </div>
                    {/if}
                  </div>

                  <!-- Dynamic Simulation Variables Inputs -->
                  {#if !isOtp}
                  <div class="mt-4 pt-3 border-t border-slate-800 text-[10px] text-slate-400 space-y-2">
                    <div class="font-bold text-slate-300 flex items-center justify-between">
                      <span class="flex items-center gap-1 text-emerald-400 font-bold">
                        <HelpCircle class="w-3.5 h-3.5" />
                        Contoh Isi untuk Meta ({detectedVariables.length} Variabel):
                      </span>
                      <span class="text-[9px] text-slate-500 font-normal">Dikirim ke Meta sebagai contoh</span>
                    </div>

                    {#if detectedVariables.length > 0}
                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-[140px] overflow-y-auto pr-1">
                        {#each detectedVariables as v}
                          <div class="flex items-center gap-1 bg-slate-900/90 p-1.5 rounded-lg border border-slate-800">
                            <span class="font-mono font-bold text-emerald-400 text-[10px] shrink-0">{v} :</span>
                            <input
                              type="text"
                              bind:value={previewVars[v]}
                              placeholder={`Nilai untuk ${v}`}
                              class="w-full px-1.5 py-0.5 rounded bg-slate-950 border border-slate-700/60 text-[10px] text-white focus:outline-none focus:border-emerald-500 font-sans"
                            />
                          </div>
                        {/each}
                      </div>
                    {:else}
                      <div class="text-[10px] text-slate-500 italic py-1">
                        Belum ada variabel &#123;&#123;1&#125;&#125;. Klik "+ Sisipkan Variabel" untuk menambahkan.
                      </div>
                    {/if}
                  </div>
                  {/if}
                </div>
              </div>
            </div>
          </div>
        </div>

        {#if formError}
          <div class="px-6 pt-3 shrink-0">
            <Alert tone="error" message={formError} ondismiss={() => (formError = null)} />
          </div>
        {/if}

        <!-- Sticky Footer Modal Action Buttons -->
        <div class="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/90 flex items-center justify-end gap-3 shrink-0 sticky bottom-0 z-10">
          <button
            type="button"
            onclick={() => (showModal = false)}
            class="py-2 px-4 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold transition cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={isSubmitting || isUploadingHeader}
            class="py-2 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-2 shadow-sm shadow-emerald-500/20 transition cursor-pointer disabled:opacity-60"
          >
            <Send class="w-3.5 h-3.5" />
            <span>{isSubmitting ? 'Memproses...' : modalMode === 'create' || editingDraft ? 'Ajukan Template ke Meta' : 'Kirim Perubahan ke Meta'}</span>
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}
