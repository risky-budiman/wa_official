<script lang="ts">
  import Alert from '$lib/components/ui/Alert.svelte';
  import PageHeader from '$lib/components/ui/PageHeader.svelte';
  import ChangeNumberWizard from '$lib/components/settings/ChangeNumberWizard.svelte';
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { apiRequest } from '$lib/api/client';
  import { authStore } from '$lib/stores/auth.svelte';
  import { channelStore } from '$lib/stores/channel.svelte';
  import { onMount } from 'svelte';
  import {
    Settings,
    Shield,
    Key,
    Save,
    CheckCircle2,
    Smartphone,
    Layers,
    Sparkles,
    RefreshCw,
    Unlink,
    Check,
    AlertCircle,
    HelpCircle,
    ExternalLink,
    Info,
    PhoneCall,
    Copy,
    X,
    Sliders,
    Clock,
    Bot,
    MessageSquare,
    Send,
    Calendar,
    BookOpen,
    Wand2,
    Lightbulb,
    ChevronDown,
    ChevronUp,
    Zap,
    Moon
  } from 'lucide-svelte';
  import { formatWhatsAppMarkdown } from '$lib/utils/whatsapp-formatter';
  import {
    codeVerificationLabel,
    messagingLimitLabel,
    phoneStatusLabel,
    qualityLabel,
    throughputLabel,
    toneDot,
    toneText,
  } from '$lib/utils/meta-status';

  let activeTab = $state<'FACEBOOK_LOGIN' | 'MANUAL'>('FACEBOOK_LOGIN');

  let wabaId = $state('');
  let appId = $state('');
  /** Facebook Login for Business configuration ID → real WhatsApp Embedded Signup */
  let esConfigId = $state('');
  /** WABA / number picked in the Embedded Signup popup (arrives by postMessage from facebook.com) */
  let esSession: { wabaId?: string; phoneNumberId?: string; coexistence?: boolean } | null = null;
  let accessToken = $state('');
  let displayPhoneNumber = $state('');
  let verifiedName = $state('');
  let saved = $state(false);
  let isSaving = $state(false);
  let isConnectingFb = $state(false);
  let isDisconnecting = $state(false);
  let fbSuccessMsg = $state<string | null>(null);
  // WhatsApp Business app (Coexistence): Meta accepts a contact / chat-history re-sync until this time
  let coexSyncUntil = $state<number | null>(null);
  let isResyncingCoex = $state(false);
  const canResyncCoex = $derived(coexSyncUntil !== null && coexSyncUntil > Date.now());
  let fbErrorMsg = $state<string | null>(null);

  // Settings form state
  let isSavingCustom = $state(false);
  let isSyncingLive = $state(false);
  let metaLive = $state<any>(null);
  let companyName = $state('');
  let webhookVerifyToken = $state('c815d80a7f3608e9edc744580250728aca2574307b8fb724');
  let customTunnelUrl = $state('');

  // Main Section Tabs: WABA Channel vs Operating Hours & AI vs Operations & SLA
  let mainSettingsTab = $state<'WABA' | 'HOURS_AI' | 'OPERATIONS'>('WABA');

  // Reactively sync active tab with URL query parameter ?tab=
  $effect(() => {
    const tabParam = $page.url.searchParams.get('tab');
    if (tabParam === 'HOURS_AI' || tabParam === 'AI' || tabParam === 'CHATBOT') {
      goto('/admin/settings/chatbot');
    } else if (tabParam === 'WABA') {
      mainSettingsTab = 'WABA';
    } else if (tabParam === 'OPERATIONS') {
      mainSettingsTab = 'OPERATIONS';
    }
  });

  // Operating Hours State
  let operatingHours = $state({
    enabled: false,
    timezone: 'Asia/Jakarta',
    days: [1, 2, 3, 4, 5],
    startTime: '08:00',
    endTime: '17:00',
  });

  // AI Agent Auto-Responder State
  let aiAgentConfig = $state({
    enabled: false,
    triggerMode: 'ALWAYS' as 'OUT_OF_HOURS' | 'ALWAYS',
    mode: 'AI_ASSISTANT' as 'AI_ASSISTANT' | 'STATIC_MESSAGE',
    provider: 'gemini' as 'gemini' | 'openai',
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    systemPrompt: '',
    staticMessage: 'Halo! Layanan kami saat ini sedang berada di luar jam operasional. Pesan Anda telah kami terima dan akan segera dibalas oleh tim kami saat jam kerja dimulai. Terima kasih! 🙏',
  });

  let isSavingHoursAi = $state(false);
  let hoursAiSuccessMsg = $state<string | null>(null);
  let hoursAiErrorMsg = $state<string | null>(null);

  // AI Agent Live Simulator Testing State
  let aiTestUserMessage = $state('Halo, saya ingin menanyakan jam buka dan produk yang tersedia.');
  let isTestingAi = $state(false);
  let aiTestResponse = $state<string | null>(null);
  let aiTestError = $state<string | null>(null);
  let showPromptGuide = $state(false);
  let appliedPresetKey = $state<string | null>(null);

  const promptPresets: Record<string, { title: string; badge: string; desc: string; text: string }> = {
    ecommerce: {
      title: '🛍️ Toko Online / E-Commerce',
      badge: 'Katalog & Resi',
      desc: 'Panduan katalog produk, cek ongkir, nomor resi pengiriman, dan kebijakan retur garansi.',
      text: `Anda adalah asisten AI resmi toko online kami di WhatsApp.
Layanan bantuan manusia saat ini sedang berada di luar jam operasional.

INFORMASI TOKO:
- Nama Toko: Toko Sukses Berkah
- Jam Buka: Senin - Sabtu 08:00 - 17:00 WIB (Minggu Libur)
- Pengiriman: J&T, SiCepat, JNE (Pesanan dikirim H+1 setelah pembayaran terverifikasi).
- Kebijakan Retur: Maksimal 2 hari setelah barang sampai dengan melampirkan video unboxing tanpa jeda.

LOGIKA & KETERAMPILAN KHUSUS (SKILLS):
1. CEK ONGKIR: Jika pelanggan menanyakan ongkos kirim, minta mereka menyebutkan Kecamatan dan Kota tujuan pengiriman.
2. CEK RESI: Jika pelanggan mengirim nomor resi atau bertanya status pesanan, sampaikan bahwa nomor resi akan segera diverifikasi oleh tim logistik saat jam kerja dimulai.
3. ESKALASI: Jika pelanggan ingin membatalkan pesanan atau komplain barang rusak, tenangkan pelanggan dan minta foto barang serta nomor invoice.
4. GAYA BICARA: Ramah, menggunakan sapaan "Kak", sopan, dan akhiri dengan emoji senyum.`,
    },
    it_support: {
      title: '💻 IT Support & SaaS Helpdesk',
      badge: 'Troubleshooting',
      desc: 'Panduan teknis penanganan kendala login, tiket error, laporan bug, dan eskalasi server.',
      text: `Anda adalah asisten AI Customer Service resmi dari tim IT Support kami.
Layanan kami saat ini berada di luar jam operasional.

INFORMASI PERUSAHAAN:
- Nama Layanan: IT Helpdesk & Software Support
- Jam Layanan Agen: Senin - Jumat 08:30 - 17:30 WIB
- Jalur Darurat: Untuk kendala server down dapat mengirim email ke ops@perusahaan.com

LOGIKA & KETERAMPILAN KHUSUS (SKILLS):
1. KENDALA LOGIN / AKUN: Minta pelanggan menyebutkan alamat email terdaftar dan screenshot kendala.
2. PERMINTAAN FITUR / DEMO: Jelaskan gambaran umum fitur utama dan tawarkan penjadwalan demo saat jam kerja.
3. KENDALA KRITIS: Jika mendeteksi sistem error atau kegagalan transaksi, sampaikan bahwa laporan telah diprioritaskan dan akan langsung diinspeksi pertama kali saat tim mulai bertugas.
4. ATURAN PENULISAN: Singkat, solutif, gunakan poin-poin terstruktur, dan jangan berikan janji kompensasi secara sepihak.`,
    },
    clinic_booking: {
      title: '🏥 Klinik & Booking Janji Temu',
      badge: 'Reservasi',
      desc: 'Pendaftaran pasien, jadwal praktek dokter, estimasi biaya, dan protokol darurat medis.',
      text: `Anda adalah asisten AI resmi dari Klinik Sehat Prima di WhatsApp.
Kantor kami sedang tutup dan akan buka kembali pada jam operasional kerja.

INFORMASI KLINIK:
- Alamat: Jl. Sudirman No. 45, Jakarta Pusat
- Jam Buka Praktek: Senin - Sabtu 09:00 - 20:00 WIB
- Layanan: Poli Gigi, Dokter Umum, Laboratorium Darah, Vaksinasi Anak.

LOGIKA & KETERAMPILAN KHUSUS (SKILLS):
1. PENDAFTARAN / BOOKING: Jika pasien ingin mendaftar, minta data berupa: (Nama Lengkap, Usia, Poli Tujuan, Tanggal Rencana Kunjungan).
2. TANYA BIAYA: Berikan estimasi kisaran biaya konsultasi mulai dari Rp 150.000.
3. KONDISI DARURAT: Jika pasien mengeluhkan gejala darurat (misal: sesak napas berat, nyeri dada), anjurkan untuk segera menuju IGD Rumah Sakit terdekat tanpa menunggu balasan chat.
4. GAYA BAHASA: Empati tinggi, ramah, menenangkan, dan profesional.`,
    },
    payment_fintech: {
      title: '💳 Fintech & Payment Gateway',
      badge: 'Keuangan',
      desc: 'Panduan pengecekan transaksi, bukti pembayaran, pendaftaran merchant, dan edukasi anti-fraud.',
      text: `Anda adalah asisten AI resmi dari IDS Payment Gateway.
Layanan bantuan agen manusia saat ini sedang berada di luar jam operasional.

INFORMASI LAYANAN:
- Jam Buka CS: Senin - Jumat 08:00 - 17:00 WIB
- Status Sistem: Layanan transaksi payment gateway & QRIS berjalan normal 24/7 otomatis.

LOGIKA & KETERAMPILAN KHUSUS (SKILLS):
1. CEK STATUS TRANSAKSI / TOPUP: Minta pelanggan melampirkan Nomor Referensi Transaksi / ID Billing dan bukti transfer.
2. PENDAFTARAN MERCHANT / MITRA: Berikan informasi bahwa registrasi merchant dapat dilakukan langsung di portal website kami.
3. KEAMANAN (SECURITY): Ingatkan pelanggan bahwa pihak perusahaan TIDAK PERNAH meminta PIN, Password, atau Kode OTP.
4. FORMAT: Padat, akurat, profesional, dan meyakinkan.`,
    },
  };

  function applyPreset(key: string) {
    if (promptPresets[key]) {
      aiAgentConfig.systemPrompt = promptPresets[key].text;
      appliedPresetKey = key;
      setTimeout(() => {
        appliedPresetKey = null;
      }, 3000);
    }
  }

  const daysOfWeek = [
    { id: 1, label: 'Senin' },
    { id: 2, label: 'Selasa' },
    { id: 3, label: 'Rabu' },
    { id: 4, label: 'Kamis' },
    { id: 5, label: 'Jumat' },
    { id: 6, label: 'Sabtu' },
    { id: 7, label: 'Minggu' },
  ];

  function toggleDay(dayId: number) {
    if (operatingHours.days.includes(dayId)) {
      operatingHours.days = operatingHours.days.filter((d) => d !== dayId);
    } else {
      operatingHours.days = [...operatingHours.days, dayId].sort();
    }
  }

  async function loadOperatingHoursSettings() {
    try {
      const res = await apiRequest<any>('/settings/operating-hours');
      if (res.success) {
        let h = res.operatingHours;
        let a = res.aiAgentConfig;

        if (typeof h === 'string') {
          try { h = JSON.parse(h); } catch (_) {}
        }
        if (typeof a === 'string') {
          try { a = JSON.parse(a); } catch (_) {}
        }

        if (h) {
          operatingHours = {
            enabled: Boolean(h.enabled),
            timezone: h.timezone || 'Asia/Jakarta',
            days: Array.isArray(h.days) ? h.days : [1, 2, 3, 4, 5],
            startTime: h.startTime || '08:00',
            endTime: h.endTime || '17:00',
          };
        }
        if (a) {
          aiAgentConfig = {
            enabled: Boolean(a.enabled),
            triggerMode: a.triggerMode || 'ALWAYS',
            mode: a.mode || 'AI_ASSISTANT',
            provider: a.provider || 'gemini',
            apiKey: a.apiKey || '',
            model: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'].includes(a.model) || (a.provider && a.provider !== 'gemini') ? a.model : 'gemini-3.5-flash-lite',
            systemPrompt: a.systemPrompt || '',
            staticMessage: a.staticMessage || 'Halo! Layanan kami saat ini sedang berada di luar jam operasional. Pesan Anda telah kami terima dan akan segera dibalas oleh tim kami saat jam kerja dimulai. Terima kasih! 🙏',
          };
        }
      }
    } catch (_) {}
  }

  async function saveOperatingHoursSettings(e?: Event) {
    if (e && e.preventDefault) e.preventDefault();
    isSavingHoursAi = true;
    hoursAiSuccessMsg = null;
    hoursAiErrorMsg = null;

    try {
      // Snapshot state to plain objects for clean JSON serialization
      const cleanHours = $state.snapshot(operatingHours);
      const cleanAi = $state.snapshot(aiAgentConfig);

      const res = await apiRequest<any>('/settings/operating-hours', {
        method: 'PATCH',
        body: JSON.stringify({
          operatingHours: cleanHours,
          aiAgentConfig: cleanAi,
        }),
      });
      isSavingHoursAi = false;

      if (res.success) {
        hoursAiSuccessMsg = 'Pengaturan jam operasional dan AI Agent berhasil disimpan!';
        setTimeout(() => (hoursAiSuccessMsg = null), 5000);
      } else {
        hoursAiErrorMsg = res.error || 'Gagal menyimpan pengaturan jam operasional';
        setTimeout(() => (hoursAiErrorMsg = null), 5000);
      }
    } catch (err: any) {
      isSavingHoursAi = false;
      hoursAiErrorMsg = err.message || 'Terjadi kesalahan sistem saat menyimpan';
      setTimeout(() => (hoursAiErrorMsg = null), 5000);
    }
  }

  async function testAiResponse() {
    if (!aiTestUserMessage.trim()) return;
    isTestingAi = true;
    aiTestResponse = null;
    aiTestError = null;

    try {
      const res = await apiRequest<any>('/settings/ai-agent/test', {
        method: 'POST',
        body: JSON.stringify({
          systemPrompt: aiAgentConfig.systemPrompt,
          userMessage: aiTestUserMessage,
          apiKey: aiAgentConfig.apiKey || undefined,
          model: aiAgentConfig.model || 'gemini-3.5-flash-lite',
        }),
      });
      isTestingAi = false;

      if (res.success && res.reply) {
        aiTestResponse = res.reply;
      } else {
        aiTestError = res.error || 'AI tidak memberikan balasan.';
      }
    } catch (err: any) {
      isTestingAi = false;
      aiTestError = err.message || 'Gagal menghubungi Gemini API';
    }
  }

  // Operations & SLA Settings State
  let maxChatsPerAgent = $state(5);
  let autoResolveHours = $state(3);
  let careWindowHours = $state(24);
  // Chat distribution (like Qontak's agent allocation)
  let assignMode = $state<'AUTO' | 'MANUAL'>('AUTO');
  let agentCanTakeUnassigned = $state(true);
  let agentCanTransfer = $state(false);
  let idleReassignMinutes = $state(0);
  const IDLE_OPTIONS = [0, 5, 10, 15, 30, 60, 120];
  let isSavingOperations = $state(false);
  let operationsSuccessMsg = $state<string | null>(null);
  let operationsErrorMsg = $state<string | null>(null);

  async function loadOperationsSettings() {
    try {
      const res = await apiRequest<{
        success: boolean;
        settings: {
          maxChatsPerAgent: number;
          autoResolveHours: number;
          careWindowHours: number;
          assignment?: { mode: 'AUTO' | 'MANUAL'; agentCanTakeUnassigned: boolean; agentCanTransfer: boolean; idleReassignMinutes: number };
        };
      }>('/settings/operations');
      if (res && res.success && res.settings) {
        maxChatsPerAgent = res.settings.maxChatsPerAgent ?? 5;
        autoResolveHours = res.settings.autoResolveHours ?? 3;
        careWindowHours = res.settings.careWindowHours ?? 24;
        const a = res.settings.assignment;
        if (a) {
          assignMode = a.mode;
          agentCanTakeUnassigned = a.agentCanTakeUnassigned;
          agentCanTransfer = a.agentCanTransfer;
          idleReassignMinutes = a.idleReassignMinutes;
        }
      }
    } catch (_) {}
  }

  async function saveOperationsSettings(e: Event) {
    e.preventDefault();
    isSavingOperations = true;
    operationsSuccessMsg = null;
    operationsErrorMsg = null;

    try {
      const res = await apiRequest<any>('/settings/operations', {
        method: 'PATCH',
        body: JSON.stringify({
          maxChatsPerAgent: Number(maxChatsPerAgent),
          autoResolveHours: Number(autoResolveHours),
          careWindowHours: Number(careWindowHours),
          assignment: {
            mode: assignMode,
            agentCanTakeUnassigned,
            agentCanTransfer,
            idleReassignMinutes: Number(idleReassignMinutes),
          },
        }),
      });
      isSavingOperations = false;

      if (res.success) {
        operationsSuccessMsg = res.message || 'Pengaturan operasional & SLA berhasil disimpan!';
        setTimeout(() => (operationsSuccessMsg = null), 4000);
      } else {
        operationsErrorMsg = res.error || 'Gagal menyimpan pengaturan operasional';
        setTimeout(() => (operationsErrorMsg = null), 4000);
      }
    } catch (err: any) {
      isSavingOperations = false;
      operationsErrorMsg = err.message || 'Gagal menyimpan pengaturan';
    }
  }

  // Copy state feedback
  let copiedUrl = $state(false);
  let copiedToken = $state(false);
  let copiedWaba = $state(false);

  function copyToClipboard(text: string, type: 'url' | 'token' | 'waba') {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
    }
    if (type === 'url') {
      copiedUrl = true;
      setTimeout(() => (copiedUrl = false), 2000);
    } else if (type === 'token') {
      copiedToken = true;
      setTimeout(() => (copiedToken = false), 2000);
    } else if (type === 'waba') {
      copiedWaba = true;
      setTimeout(() => (copiedWaba = false), 2000);
    }
  }

  // Number status as Meta reports it; until the first sync, fall back to what we stored locally
  let liveQuality = $derived(qualityLabel(metaLive?.qualityRating || channelStore.channel?.qualityRating));
  let livePhoneStatus = $derived(phoneStatusLabel(metaLive?.phoneStatus));
  let liveOtp = $derived(codeVerificationLabel(metaLive?.codeVerificationStatus, metaLive?.phoneStatus));
  let liveLimit = $derived(messagingLimitLabel(metaLive?.messagingLimitTier, metaLive?.messagingLimitSource));
  let liveThroughput = $derived(throughputLabel(metaLive?.throughputLevel));

  // Dynamic Webhook URL based on user's current environment/host
  let webhookCallbackUrl = $derived.by(() => {
    if (customTunnelUrl.trim()) {
      const clean = customTunnelUrl.trim().replace(/\/+$/, '');
      return clean.endsWith('/api/v1/webhook') ? clean : `${clean}/api/v1/webhook`;
    }
    if (typeof window !== 'undefined') {
      const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
      if (isLocal) {
        return `http://${window.location.hostname}:3000/api/v1/webhook`;
      }
      return `${window.location.origin}/api/v1/webhook`;
    }
    return 'http://localhost:3000/api/v1/webhook';
  });

  async function loadSettings() {
    await channelStore.checkStatus();
    if (channelStore.channel?.companyName) {
      companyName = channelStore.channel.companyName;
    }

    const res = await apiRequest<any>('/settings/waba');
    if (res.success) {
      if (res.webhookVerifyToken) {
        webhookVerifyToken = res.webhookVerifyToken;
      }
      if (res.metaLive) {
        metaLive = res.metaLive;
        if (res.metaLive.companyName) {
          companyName = res.metaLive.companyName;
        }
      }
      if (res.organization) {
        wabaId = res.organization.wabaId || '';
        appId = res.organization.appId || '';
        esConfigId = res.organization.embeddedSignupConfigId || '';
        if (!companyName && res.organization.name) {
          companyName = res.organization.name;
        }
      }
      if (res.phoneNumbers && res.phoneNumbers.length > 0) {
        displayPhoneNumber = res.phoneNumbers[0].displayPhoneNumber || '';
        verifiedName = res.phoneNumbers[0].verifiedName || '';
        const onboarded = res.phoneNumbers[0].coexistenceOnboardedAt;
        coexSyncUntil = onboarded ? new Date(onboarded).getTime() + 24 * 60 * 60 * 1000 : null;
      } else {
        coexSyncUntil = null;
      }
    }
  }

  async function resyncCoexistence() {
    isResyncingCoex = true;
    fbSuccessMsg = null;
    fbErrorMsg = null;
    const res = await apiRequest<any>('/settings/waba/coexistence/resync', { method: 'POST' });
    isResyncingCoex = false;
    if (res.success) {
      fbSuccessMsg = res.message || 'Sinkronisasi kontak & riwayat chat dimulai.';
      setTimeout(() => (fbSuccessMsg = null), 6000);
    } else {
      fbErrorMsg = res.error || 'Gagal memulai sinkronisasi kontak & riwayat chat.';
    }
  }

  async function syncFromMetaLive() {
    isSyncingLive = true;
    fbSuccessMsg = null;
    fbErrorMsg = null;
    const res = await apiRequest<any>('/settings/waba/sync', { method: 'POST' });
    isSyncingLive = false;
    if (res.success) {
      if (res.metaLive) {
        metaLive = res.metaLive;
        if (res.metaLive.companyName) {
          companyName = res.metaLive.companyName;
        }
      }
      fbSuccessMsg = 'Data verifikasi, nama akun resmi, dan rating kualitas berhasil disinkronkan langsung secara dinamis dari Meta Graph API!';
      await channelStore.checkStatus();
      await loadSettings();
      setTimeout(() => (fbSuccessMsg = null), 4000);
    } else {
      fbErrorMsg = res.error || 'Gagal menyinkronkan data langsung dari Meta API';
    }
  }

  async function handleManualSave(e: Event) {
    e.preventDefault();
    isSaving = true;
    const res = await apiRequest<any>('/settings/waba', {
      method: 'POST',
      body: JSON.stringify({
        wabaId: wabaId.trim(),
        appId: appId.trim(),
        accessToken: accessToken.trim(),
        displayPhoneNumber: displayPhoneNumber.trim(),
        verifiedName: verifiedName.trim(),
      }),
    });
    isSaving = false;

    if (res.success) {
      saved = true;
      if (res.connectedChannel) {
        channelStore.setConnected(res.connectedChannel);
      }
      fbSuccessMsg = 'Konfigurasi WABA & Nomor WhatsApp berhasil disimpan dan terhubung!';
      await loadSettings();
      setTimeout(() => {
        saved = false;
        fbSuccessMsg = null;
      }, 4000);
    } else {
      fbErrorMsg = res.error || 'Gagal menyimpan konfigurasi WABA';
    }
  }

  // 🔴 Disconnect current WABA connection
  let showChangeNumber = $state(false);

  async function handleNumberChanged() {
    await channelStore.checkStatus();
    await loadSettings();
  }

  async function disconnectChannel() {
    if (!confirm('Putuskan nomor WhatsApp ini? Pesan baru tidak akan masuk sampai nomor dihubungkan lagi. Riwayat percakapan tetap tersimpan.')) return;

    isDisconnecting = true;
    const res = await apiRequest('/settings/waba/disconnect', { method: 'POST' });
    isDisconnecting = false;

    if (res.success) {
      channelStore.setDisconnected();
      wabaId = '';
      accessToken = '';
      displayPhoneNumber = '';
      verifiedName = '';
      fbSuccessMsg = 'Koneksi saluran WhatsApp berhasil diputuskan. Status di Header kini Disconnected.';
      setTimeout(() => (fbSuccessMsg = null), 5000);
    } else {
      fbErrorMsg = res.error || 'Gagal memutuskan koneksi WhatsApp';
    }
  }

  let isProcessingOAuth = false;

  // 🔵 Launch Meta Embedded Signup / Login with Facebook
  /**
   * mode "new": Embedded Signup — create a WABA / register a NEW number in Meta's popup.
   * mode "existing": plain Facebook Login — share a WABA whose number is already on the Cloud API
   * (Embedded Signup does not let you pick numbers that are already registered).
   * mode "coexistence": Embedded Signup for a number used in the WhatsApp Business app — the number
   * stays active on the phone and is also on the Cloud API (the owner scans a QR code in the app).
   */
  async function connectWithFacebook(mode: 'new' | 'existing' | 'coexistence' = 'new') {
    fbSuccessMsg = null;
    fbErrorMsg = null;
    isProcessingOAuth = false;

    let realAppId = appId.trim();

    if (!realAppId) {
      const res = await apiRequest<any>('/settings/waba');
      if (res && res.success) {
        realAppId = (res.organization?.appId || res.appId || '').trim();
        if (realAppId) appId = realAppId;
      }
    }

    if (!realAppId) {
      fbErrorMsg = 'Meta App ID belum dikonfigurasi pada file .env server backend (META_APP_ID). Harap periksa nilai META_APP_ID di file .env server backend.';
      return;
    }

    // Real WhatsApp Embedded Signup (Tech Provider): the customer can create/choose a WABA and number
    if (esConfigId && (mode === 'new' || mode === 'coexistence')) {
      try {
        await loadFacebookSdk(realAppId);
      } catch {
        fbErrorMsg = 'Gagal memuat Facebook SDK. Periksa koneksi atau ekstensi pemblokir iklan.';
        return;
      }
      isConnectingFb = true;
      esSession = null;
      (window as any).FB.login(
        (response: any) => {
          const code = response?.authResponse?.code;
          if (code) finishEmbeddedSignup(code, mode === 'coexistence');
          else {
            isConnectingFb = false;
            fbErrorMsg = 'Pendaftaran WhatsApp dibatalkan atau tidak selesai.';
          }
        },
        {
          config_id: esConfigId,
          response_type: 'code',
          override_default_response_type: true,
          // ES v4 must be named explicitly: without "version" Meta falls back to the retired
          // v2/v3 flow and the popup only shows "Sorry, something went wrong".
          extras: {
            setup: {},
            sessionInfoVersion: '3',
            version: 'v4',
            ...(mode === 'coexistence' ? { featureType: 'whatsapp_business_app_onboarding' } : {}),
          },
        }
      );
      return;
    }

    isConnectingFb = true;
    const redirectUri = encodeURIComponent(window.location.origin + '/admin/settings');
    const oauthUrl = `https://www.facebook.com/v20.0/dialog/oauth?client_id=${realAppId}&redirect_uri=${redirectUri}&scope=whatsapp_business_management,whatsapp_business_messaging&response_type=code`;
    
    const popup = window.open(oauthUrl, 'FacebookLogin', 'width=650,height=750,scrollbars=yes');
    if (!popup) {
      fbErrorMsg = 'Jendela popup terblokir oleh browser Anda. Harap izinkan popup di browser untuk domain ini.';
      isConnectingFb = false;
      return;
    }

    const pollTimer = setInterval(async () => {
      if (popup.closed) {
        clearInterval(pollTimer);
        if (!isProcessingOAuth) {
          isConnectingFb = false;
          await channelStore.checkStatus();
          await loadSettings();
        }
      }
    }, 1000);
  }

  let fbSdkPromise: Promise<void> | null = null;
  function loadFacebookSdk(appIdForSdk: string): Promise<void> {
    if ((window as any).FB) return Promise.resolve();
    if (fbSdkPromise) return fbSdkPromise;
    fbSdkPromise = new Promise<void>((resolve, reject) => {
      (window as any).fbAsyncInit = () => {
        (window as any).FB.init({ appId: appIdForSdk, autoLogAppEvents: true, xfbml: false, version: 'v21.0' });
        resolve();
      };
      const script = document.createElement('script');
      script.src = 'https://connect.facebook.net/en_US/sdk.js';
      script.async = true;
      script.defer = true;
      script.crossOrigin = 'anonymous';
      script.onerror = () => {
        fbSdkPromise = null;
        reject(new Error('sdk'));
      };
      document.body.appendChild(script);
    });
    return fbSdkPromise;
  }

  /** Code from FB.login + the WABA/number from the popup → one request (no race between the two). */
  async function finishEmbeddedSignup(code: string, coexistence = false) {
    fbSuccessMsg = 'Menyelesaikan pendaftaran WhatsApp Business…';
    fbErrorMsg = null;
    // sessionInfo usually arrives just before the login callback; wait briefly for it
    for (let i = 0; i < 20 && !esSession; i++) await new Promise((r) => setTimeout(r, 150));
    try {
      const res = await apiRequest<any>('/settings/waba/embedded-signup', {
        method: 'POST',
        body: JSON.stringify({
          code, // SDK codes are exchanged without redirect_uri
          wabaId: esSession?.wabaId,
          phoneNumberId: esSession?.phoneNumberId,
          coexistence: coexistence || esSession?.coexistence === true,
        }),
      });
      if (res.success && res.connectedChannel) {
        channelStore.setConnected(res.connectedChannel);
        await channelStore.checkStatus();
        await loadSettings();
        applySignupResult(res);
      } else {
        fbSuccessMsg = null;
        fbErrorMsg = res.error || 'Gagal menyelesaikan pendaftaran WhatsApp';
      }
    } catch (err: any) {
      fbSuccessMsg = null;
      fbErrorMsg = err?.message || 'Gagal terhubung dengan Facebook';
    } finally {
      isConnectingFb = false;
    }
  }

  /** Success message, or the remaining steps (webhook subscription / PIN registration). */
  function applySignupResult(res: any) {
    const warnings: string[] = res.warnings || [];
    if (warnings.length) {
      fbSuccessMsg = null;
      fbErrorMsg = warnings.join(' ');
      // Unregistered number → continue straight into the PIN step of the number wizard
      if (res.needsRegistration) showChangeNumber = true;
    } else {
      fbSuccessMsg = res.coexistence
        ? 'Nomor terhubung dan tetap aktif di aplikasi WhatsApp Business. Kontak & riwayat chat sedang disinkronkan — buka aplikasi di HP minimal sekali tiap 14 hari agar koneksi tidak terputus.'
        : 'Selamat! Akun WhatsApp Business resmi Anda berhasil terhubung.';
      setTimeout(() => (fbSuccessMsg = null), 6000);
    }
  }

  async function handleOAuthCode(code: string) {
    if (isProcessingOAuth) return;
    isProcessingOAuth = true;
    isConnectingFb = true;
    fbSuccessMsg = 'Menerima otorisasi Facebook, mengambil data akun WhatsApp asli dari Meta...';
    
    const redirectUri = window.location.origin + '/admin/settings';

    try {
      const res = await apiRequest<any>('/settings/waba/embedded-signup', {
        method: 'POST',
        body: JSON.stringify({
          code,
          redirectUri,
        }),
      });

      if (res.success && res.connectedChannel) {
        channelStore.setConnected(res.connectedChannel);
        await channelStore.checkStatus();
        await loadSettings();
        applySignupResult(res);
      } else {
        fbSuccessMsg = null;
        fbErrorMsg = res.error || 'Gagal menyelesaikan otorisasi Facebook';
      }
    } catch (err: any) {
      fbSuccessMsg = null;
      fbErrorMsg = err.message || 'Gagal terhubung dengan Facebook';
    } finally {
      isConnectingFb = false;
      isProcessingOAuth = false;
    }
  }



  onMount(() => {
    // 1. Check tab URL parameter or OAuth redirect containing ?code=
    const urlParams = new URLSearchParams(window.location.search);
    const tabParam = urlParams.get('tab');
    if (tabParam === 'HOURS_AI' || tabParam === 'AI' || tabParam === 'CHATBOT') {
      mainSettingsTab = 'HOURS_AI';
    }

    const code = urlParams.get('code');
    if (code) {
      if (window.opener && window.opener !== window) {
        try {
          window.opener.postMessage({ type: 'FB_AUTH_CODE', code }, '*');
        } catch (_) {}
        window.close();
        return;
      } else {
        handleOAuthCode(code);
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }

    // 2. Listen for postMessage from popup window or Meta Embedded Signup
    const messageListener = (event: MessageEvent) => {
      // 🔒 OAuth code only from our own popup page
      if (event.data?.type === 'FB_AUTH_CODE' && event.data.code) {
        if (event.origin !== window.location.origin) return;
        handleOAuthCode(event.data.code);
        return;
      }
      // 🔒 Embedded Signup session info only from Facebook
      let host = '';
      try {
        host = new URL(event.origin).hostname;
      } catch {
        return;
      }
      if (host !== 'facebook.com' && !host.endsWith('.facebook.com')) return;
      let data: any = event.data;
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;
      if (data.event === 'FINISH' || data.event === 'FINISH_ONLY_WABA' || data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING') {
        esSession = {
          wabaId: data.data?.waba_id,
          phoneNumberId: data.data?.phone_number_id,
          coexistence: data.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
        };
      } else if (data.event === 'CANCEL') {
        const step = data.data?.current_step ? ` (berhenti di langkah: ${data.data.current_step})` : '';
        fbErrorMsg = `Pendaftaran WhatsApp dibatalkan${step}.`;
        isConnectingFb = false;
      } else if (data.event === 'ERROR') {
        fbErrorMsg = `Meta: ${data.data?.error_message || 'pendaftaran gagal'}.`;
        isConnectingFb = false;
      }
    };

    window.addEventListener('message', messageListener);

    loadSettings();
    loadOperationsSettings();
    loadOperatingHoursSettings();

    return () => {
      window.removeEventListener('message', messageListener);
    };
  });
</script>

<div class="ui-page max-w-5xl">
  {#if authStore.role && authStore.role !== 'ADMINISTRATOR' && authStore.role !== 'SUPER_ADMIN'}
    <!-- Access Denied View for Non-Admins -->
    <div class="p-10 max-w-md mx-auto text-center space-y-4 py-16">
      <div class="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
        <Shield class="w-8 h-8" />
      </div>
      <h2 class="text-lg font-semibold text-slate-900 dark:text-white">Khusus Administrator</h2>
      <p class="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        Halaman Pengaturan Saluran WABA dan Meta Cloud API hanya dapat diakses dan dikonfigurasi oleh akun dengan hak akses <strong class="text-slate-700 dark:text-slate-200">Administrator</strong>.
      </p>
      <a
        href="/inbox"
        class="inline-flex items-center gap-2 py-2.5 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition cursor-pointer"
      >
        Kembali ke Live Inbox
      </a>
    </div>
  {:else}
    <PageHeader
      title="Saluran WhatsApp"
      description="Hubungkan nomor WhatsApp Business resmi Anda dan atur kapasitas serta SLA tim."
      icon={Smartphone}
    />

  {#if fbSuccessMsg}
    <Alert tone="success" message={fbSuccessMsg} />
  {/if}
  {#if fbErrorMsg}
    <Alert tone="error" message={fbErrorMsg} />
  {/if}

  <!-- ══════════════════════════════════════════════════════════════ -->
  <!-- MAIN SETTINGS TOP TABS                                       -->
  <!-- ══════════════════════════════════════════════════════════════ -->
  <div class="flex items-center gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-slate-900">
    <button
      onclick={() => (mainSettingsTab = 'WABA')}
      class="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition {mainSettingsTab === 'WABA' 
        ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm border border-slate-200/80 dark:border-slate-700/80' 
        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}"
    >
      <Smartphone class="w-4 h-4" />
      <span>Saluran WhatsApp (WABA)</span>
    </button>


    <button
      onclick={() => (mainSettingsTab = 'OPERATIONS')}
      class="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition {mainSettingsTab === 'OPERATIONS' 
        ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm border border-slate-200/80 dark:border-slate-700/80' 
        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}"
    >
      <Sliders class="w-4 h-4" />
      <span>Kapasitas & SLA</span>
    </button>
  </div>

  <!-- ══════════════════════════════════════════════════════════════ -->
  <!-- TAB CONTENT 1: WABA CHANNEL SETTINGS                         -->
  <!-- ══════════════════════════════════════════════════════════════ -->
  {#if mainSettingsTab === 'WABA'}
    {#if channelStore.isConnected && channelStore.channel}
      <div class="space-y-6">
        <!-- Status Saluran Aktif Card (Ultra Precision & Modern UI) -->
        <div class="ui-card overflow-hidden">
          <!-- Card Header with Channel Info & Action Buttons -->
          <div class="p-5 sm:p-6 bg-slate-50/50 dark:bg-slate-950/40 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div class="flex items-center gap-4">
              <div class="w-12 h-12 rounded-2xl bg-emerald-500/10 dark:bg-emerald-950/60 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 shadow-sm">
                <Smartphone class="w-6 h-6 stroke-[2.2]" />
              </div>
              
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <h3 class="text-base font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
                    <span>{companyName || channelStore.channel?.companyName || '-'}</span>
                  </h3>
                  <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold border border-emerald-500/20">
                    <span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                    Saluran Terhubung
                  </span>
                  <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold border border-indigo-500/20 font-mono">
                    <Sparkles class="w-3 h-3 text-indigo-500" />
                    Meta Live v20.0
                  </span>
                </div>

                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                  <span class="font-mono font-bold text-slate-800 dark:text-slate-200">
                    {channelStore.channel.displayPhoneNumber}
                  </span>
                  <span class="text-slate-300 dark:text-slate-700">•</span>
                  <div class="flex items-center gap-1 font-sans">
                    <span class="text-slate-400">Nama Akun WhatsApp:</span>
                    <span class="font-bold text-emerald-700 dark:text-emerald-400">
                      {channelStore.channel.verifiedName.replace(/\s*\(Verified\)/gi, '')}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Action Buttons (Pixel-Perfect Alignment) -->
            <div class="flex items-center gap-2 self-start md:self-auto shrink-0">
              <button
                onclick={syncFromMetaLive}
                disabled={isSyncingLive}
                class="h-9 px-3.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700/80 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-2 transition shadow-sm cursor-pointer disabled:opacity-60"
                title="Perbarui status verifikasi langsung dari Meta Graph API"
              >
                <RefreshCw class="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 {isSyncingLive ? 'animate-spin text-emerald-500' : ''}" />
                <span>{isSyncingLive ? 'Menyinkronkan...' : 'Sinkronkan Meta'}</span>
              </button>

              {#if canResyncCoex}
                <button
                  onclick={resyncCoexistence}
                  disabled={isResyncingCoex}
                  class="h-9 px-3.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-slate-700/80 border border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-400 text-xs font-semibold flex items-center gap-2 transition shadow-sm cursor-pointer disabled:opacity-60"
                  title="Impor ulang kontak & riwayat chat dari aplikasi WhatsApp Business (hanya bisa dalam 24 jam sejak nomor dihubungkan, sampai {new Date(coexSyncUntil ?? 0).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })})"
                >
                  <RefreshCw class="w-3.5 h-3.5 {isResyncingCoex ? 'animate-spin' : ''}" />
                  <span>{isResyncingCoex ? 'Meminta...' : 'Sinkron ulang chat HP'}</span>
                </button>
              {/if}

              <button
                onclick={() => (showChangeNumber = true)}
                class="h-9 px-3.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700/80 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-2 transition shadow-sm cursor-pointer"
                title="Ganti ke nomor WhatsApp lain"
              >
                <Smartphone class="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                <span>Ganti nomor</span>
              </button>

              <button
                onclick={disconnectChannel}
                disabled={isDisconnecting}
                class="h-9 px-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                title="Putuskan koneksi nomor ini"
              >
                <Unlink class="w-3.5 h-3.5" />
                <span>{isDisconnecting ? 'Memutuskan...' : 'Putuskan'}</span>
              </button>
            </div>
          </div>

          <!-- Metrics Grid -->
          <div class="p-5 sm:p-6 space-y-4">
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 flex flex-col justify-between space-y-1.5">
                <span class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Perusahaan Terdaftar</span>
                <span class="text-xs font-bold text-slate-900 dark:text-white truncate">{companyName || 'IDS Payment'}</span>
              </div>

              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 flex flex-col justify-between space-y-1.5">
                <div class="flex items-center justify-between">
                  <span class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">WABA ID Resmi</span>
                  <button onclick={() => copyToClipboard(channelStore.channel?.wabaId || wabaId || '-', 'waba')} class="text-[11px] text-slate-500 hover:text-emerald-600 transition flex items-center gap-1 cursor-pointer">
                    {#if copiedWaba}<Check class="w-3 h-3 text-emerald-500" />{:else}<Copy class="w-3 h-3" />{/if}
                  </button>
                </div>
                <span class="text-xs font-mono font-bold text-slate-900 dark:text-white truncate">{channelStore.channel?.wabaId || wabaId || '-'}</span>
              </div>

              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 flex flex-col justify-between space-y-1.5">
                <span class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Status Nomor</span>
                <div class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full {toneDot(livePhoneStatus.tone)}"></span>
                  <span class="text-xs font-bold {toneText(livePhoneStatus.tone)}">{livePhoneStatus.text}</span>
                </div>
                <span class="text-[10px] {toneText(liveOtp.tone)}" title={liveOtp.hint || ''}>OTP: {liveOtp.text}</span>
              </div>

              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 flex flex-col justify-between space-y-1.5">
                <span class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Kualitas Pesan</span>
                <div class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full {toneDot(liveQuality.tone)}"></span>
                  <span class="text-xs font-bold {toneText(liveQuality.tone)}">{liveQuality.text}</span>
                </div>
                <span class="text-[10px] text-slate-500 dark:text-slate-400">Kecepatan: {liveThroughput.text}</span>
              </div>

              <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800/80 flex flex-col justify-between space-y-1.5">
                <span class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Limit Pesan Meta</span>
                <span class="text-xs font-bold {liveLimit.tone === 'muted' ? toneText('muted') : 'text-indigo-700 dark:text-indigo-400'}" title="Pelanggan unik yang boleh dihubungi di luar jendela layanan 24 jam, untuk semua nomor di Business Portfolio">{liveLimit.text}</span>
                {#if liveLimit.hint}<span class="text-[10px] font-mono text-slate-500 dark:text-slate-400">{liveLimit.hint}</span>{/if}
              </div>
            </div>
          </div>
        </div>

        <!-- Webhook Configuration Box -->
        <div class="ui-card p-6 space-y-4">
          <h3 class="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Layers class="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Pengaturan Webhook Meta Developer
          </h3>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label for="cb_url" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Callback URL (Webhook)</label>
              <div class="flex items-center gap-2">
                <input id="cb_url" type="text" readonly value={webhookCallbackUrl} class="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-300" />
                <button onclick={() => copyToClipboard(webhookCallbackUrl, 'url')} class="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-semibold transition cursor-pointer">
                  {#if copiedUrl}<Check class="w-4 h-4 text-emerald-500" />{:else}<Copy class="w-4 h-4 text-slate-600 dark:text-slate-400" />{/if}
                </button>
              </div>
            </div>
            <div>
              <label for="v_tok" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Verify Token</label>
              <div class="flex items-center gap-2">
                <input id="v_tok" type="text" readonly value={webhookVerifyToken} class="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-300" />
                <button onclick={() => copyToClipboard(webhookVerifyToken, 'token')} class="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-semibold transition cursor-pointer">
                  {#if copiedToken}<Check class="w-4 h-4 text-emerald-500" />{:else}<Copy class="w-4 h-4 text-slate-600 dark:text-slate-400" />{/if}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    {:else}
      <!-- Disconnected State: Facebook vs Manual Setup -->
      <div class="space-y-6">
        <div class="flex p-1.5 bg-slate-200/80 dark:bg-slate-900 rounded-2xl text-xs font-bold w-fit border border-slate-300/60 dark:border-slate-800">
          <button onclick={() => (activeTab = 'FACEBOOK_LOGIN')} class="py-2 px-4 rounded-xl transition cursor-pointer flex items-center gap-2 {activeTab === 'FACEBOOK_LOGIN' ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-sm' : 'text-slate-600 dark:text-slate-400'}">
            <div class="w-4 h-4 rounded-full bg-[#1877F2] text-white flex items-center justify-center text-[11px] font-bold font-serif">f</div>
            Login with Facebook (Otomatis)
          </button>
          <button onclick={() => (activeTab = 'MANUAL')} class="py-2 px-4 rounded-xl transition cursor-pointer flex items-center gap-2 {activeTab === 'MANUAL' ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm' : 'text-slate-600 dark:text-slate-400'}">
            <Key class="w-3.5 h-3.5" />
            Konfigurasi Manual (Developer)
          </button>
        </div>

        {#if activeTab === 'FACEBOOK_LOGIN'}
          <div class="ui-card p-6 space-y-5">
            <div class="flex items-start gap-4">
              <div class="w-12 h-12 rounded-2xl bg-[#1877F2]/10 text-[#1877F2] flex items-center justify-center font-bold text-2xl font-serif shrink-0 border border-[#1877F2]/20">f</div>
              <div>
                <h3 class="text-sm font-bold text-slate-900 dark:text-white">Meta WhatsApp Embedded Signup</h3>
                <p class="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">Hubungkan akun Facebook Anda untuk mengotorisasi nomor WhatsApp Business secara instan ke sistem CRM ini.</p>
              </div>
            </div>
            <div class="p-4 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/40 text-xs text-blue-800 dark:text-blue-300 leading-relaxed flex items-center gap-3">
              <Zap class="w-4 h-4 shrink-0 text-[#1877F2]" />
              <span>Integrasi otomatis via Meta Tech Provider. Pengguna tidak perlu memasukkan App ID manual.</span>
            </div>
            {#if esConfigId}
              <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <button type="button" onclick={() => connectWithFacebook('existing')} disabled={isConnectingFb} class="flex flex-col items-start gap-1 rounded-xl border-2 border-[#1877F2] bg-[#1877F2] p-4 text-left text-white shadow-md transition hover:bg-[#166fe5] disabled:opacity-60 cursor-pointer">
                  <span class="flex items-center gap-2 text-xs font-bold">
                    {#if isConnectingFb}<span class="h-4 w-4 rounded-full border-2 border-white border-t-transparent animate-spin"></span>{:else}<span class="flex h-4 w-4 items-center justify-center rounded-full bg-white font-serif text-[11px] font-bold text-[#1877F2]">f</span>{/if}
                    Hubungkan nomor yang sudah ada
                  </span>
                  <span class="text-[11px] leading-snug text-white/85">Nomor sudah aktif di WhatsApp Business Platform (pernah terhubung sebelumnya).</span>
                </button>
                <button type="button" onclick={() => connectWithFacebook('new')} disabled={isConnectingFb} class="flex flex-col items-start gap-1 rounded-xl border-2 border-[#1877F2]/40 bg-white p-4 text-left text-[#1877F2] transition hover:border-[#1877F2] disabled:opacity-60 dark:bg-slate-900 cursor-pointer">
                  <span class="flex items-center gap-2 text-xs font-bold">
                    <span class="flex h-4 w-4 items-center justify-center rounded-full bg-[#1877F2] font-serif text-[11px] font-bold text-white">f</span>
                    Daftarkan nomor baru
                  </span>
                  <span class="text-[11px] leading-snug text-slate-500 dark:text-slate-400">Embedded Signup Meta: buat/pilih akun WhatsApp Business &amp; verifikasi nomor baru lewat OTP.</span>
                </button>
                <button type="button" onclick={() => connectWithFacebook('coexistence')} disabled={isConnectingFb} class="flex flex-col items-start gap-1 rounded-xl border-2 border-emerald-500/40 bg-white p-4 text-left text-emerald-700 transition hover:border-emerald-500 disabled:opacity-60 dark:bg-slate-900 dark:text-emerald-400 cursor-pointer">
                  <span class="flex items-center gap-2 text-xs font-bold">
                    <Smartphone class="h-4 w-4" />
                    Pakai nomor WhatsApp Business App
                  </span>
                  <span class="text-[11px] leading-snug text-slate-500 dark:text-slate-400">Nomor tetap aktif di aplikasi WhatsApp Business di HP (Coexistence). Scan QR dari aplikasi; kontak &amp; riwayat chat ikut tersinkron.</span>
                </button>
              </div>
            {:else}
              <button onclick={() => connectWithFacebook('existing')} disabled={isConnectingFb} class="py-3 px-6 rounded-xl bg-[#1877F2] hover:bg-[#166fe5] text-white font-bold text-xs flex items-center gap-2.5 shadow-md transition cursor-pointer">
                {#if isConnectingFb}<div class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></div>{:else}<div class="w-4 h-4 rounded-full bg-white text-[#1877F2] flex items-center justify-center text-[11px] font-bold font-serif">f</div>{/if}
                <span>Lanjutkan dengan Facebook</span>
              </button>
            {/if}
          </div>
        {:else}
          <form onsubmit={handleManualSave} class="space-y-6">
            <div class="ui-card p-6 space-y-4">
              <h3 class="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2"><Smartphone class="w-4 h-4 text-emerald-600" /> Informasi Nomor WhatsApp</h3>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label for="m_phone" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Nomor WhatsApp</label>
                  <input id="m_phone" type="text" bind:value={displayPhoneNumber} placeholder="+62 812-3456-7890" class="ui-input font-mono" required />
                </div>
                <div>
                  <label for="m_name" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Nama Tampilan Bisnis</label>
                  <input id="m_name" type="text" bind:value={verifiedName} placeholder="PT WhatsApp CRM Indonesia" class="ui-input" required />
                </div>
              </div>
            </div>
            <div class="ui-card p-6 space-y-4">
              <h3 class="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2"><Key class="w-4 h-4 text-emerald-600" /> Kredensial Meta Developer</h3>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label for="waba_id" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">WABA ID</label>
                  <input id="waba_id" type="text" bind:value={wabaId} placeholder="109823471092834" class="ui-input" />
                </div>
                <div>
                  <label for="p_id" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Phone Number ID</label>
                  <input id="p_id" type="text" bind:value={appId} placeholder="102938475610293" class="ui-input" />
                </div>
              </div>
              <div>
                <label for="s_tok" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">System User Permanent Token</label>
                <textarea id="s_tok" rows="3" bind:value={accessToken} placeholder="EAAGm0PX4ZCBO..." class="ui-input font-mono"></textarea>
              </div>
            </div>
            <div class="flex justify-end pt-2">
              <button type="submit" disabled={isSaving} class="py-3 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-2 shadow-md transition cursor-pointer">
                <Save class="w-4 h-4" />
                {isSaving ? 'Menyimpan...' : 'Simpan & Hubungkan WABA'}
              </button>
            </div>
          </form>
        {/if}
      </div>
    {/if}

  <!-- ══════════════════════════════════════════════════════════════ -->
  <!-- TAB CONTENT 2: JAM OPERASIONAL & AI AGENT                   -->
  <!-- ══════════════════════════════════════════════════════════════ -->
  {:else if mainSettingsTab === 'HOURS_AI'}
    {#if hoursAiSuccessMsg}
      <Alert tone="success" message={hoursAiSuccessMsg} />
    {/if}

    {#if hoursAiErrorMsg}
      <Alert tone="error" message={hoursAiErrorMsg} />
    {/if}

    <form onsubmit={saveOperatingHoursSettings} class="space-y-6">
      <!-- 1. Card Jadwal Jam Operasional -->
      <div class="ui-card p-6 space-y-5">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Clock class="w-5 h-5" />
            </div>
            <div>
              <h3 class="text-sm font-bold text-slate-900 dark:text-white">Jadwal Jam Operasional Layanan</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">Atur hari dan jam kerja agen manusia untuk menangani chat pelanggan</p>
            </div>
          </div>

          <!-- Toggle Enable Switch -->
          <label class="relative inline-flex items-center cursor-pointer">
            <input type="checkbox" bind:checked={operatingHours.enabled} class="sr-only peer" />
            <div class="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
          </label>
        </div>

        {#if operatingHours.enabled}
          <div class="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
            <!-- Hari Kerja Selector -->
            <div>
              <div class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Hari Kerja Operasional:</div>
              <div class="flex flex-wrap gap-2">
                {#each daysOfWeek as day}
                  <button
                    type="button"
                    onclick={() => toggleDay(day.id)}
                    class="py-2 px-4 rounded-xl text-xs font-bold transition cursor-pointer {operatingHours.days.includes(day.id) 
                      ? 'bg-emerald-600 text-white shadow-sm shadow-emerald-500/20' 
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'}"
                  >
                    {day.label}
                  </button>
                {/each}
              </div>
            </div>

            <!-- Jam Buka & Jam Tutup + Timezone -->
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
              <div>
                <label for="start_time" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Jam Mulai Layanan</label>
                <input
                  id="start_time"
                  type="time"
                  bind:value={operatingHours.startTime}
                  class="ui-input"
                  required
                />
              </div>

              <div>
                <label for="end_time" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Jam Tutup Layanan</label>
                <input
                  id="end_time"
                  type="time"
                  bind:value={operatingHours.endTime}
                  class="ui-input"
                  required
                />
              </div>

              <div>
                <label for="tz_select" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Zona Waktu</label>
                <select
                  id="tz_select"
                  bind:value={operatingHours.timezone}
                  class="ui-input"
                >
                  <option value="Asia/Jakarta">WIB (Asia/Jakarta - UTC+7)</option>
                  <option value="Asia/Makassar">WITA (Asia/Makassar - UTC+8)</option>
                  <option value="Asia/Jayapura">WIT (Asia/Jayapura - UTC+9)</option>
                </select>
              </div>
            </div>
          </div>
        {:else}
          <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
            Jam operasional dinonaktifkan. Sistem menganggap layanan pelanggan buka 24 jam setiap hari.
          </div>
        {/if}
      </div>

      <!-- 2. Card AI Agent Auto-Responder di Luar Jam Operasional -->
      <div class="ui-card p-6 space-y-5">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Bot class="w-5 h-5" />
            </div>
            <div>
              <h3 class="text-sm font-bold text-slate-900 dark:text-white">AI Agent Auto-Responder di Luar Jam Kerja</h3>
              <p class="text-xs text-slate-500 dark:text-slate-400">Secara otomatis menjawab dan melayani pelanggan dengan cerdas saat kantor tutup</p>
            </div>
          </div>

          <!-- Toggle Enable Switch -->
          <label class="relative inline-flex items-center cursor-pointer">
            <input type="checkbox" bind:checked={aiAgentConfig.enabled} class="sr-only peer" />
            <div class="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
          </label>
        </div>

        {#if aiAgentConfig.enabled}
          <div class="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-5">
            <!-- Pilihan Waktu & Jadwal Respon AI -->
            <div>
              <div class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Kapan AI Agent Harus Menjawab:</div>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  onclick={() => (aiAgentConfig.triggerMode = 'ALWAYS')}
                  class="p-3.5 rounded-xl border text-left transition cursor-pointer {aiAgentConfig.triggerMode === 'ALWAYS'
                    ? 'bg-emerald-50/60 dark:bg-emerald-950/40 border-emerald-500 text-emerald-900 dark:text-emerald-200 ring-2 ring-emerald-500/20'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'}"
                >
                  <div class="flex items-center gap-2 font-bold text-xs mb-1">
                    <Zap class="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>⚡ Selalu Aktif 24 Jam (Setiap Chat Baru)</span>
                  </div>
                  <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    AI otomatis menjawab setiap pesan WhatsApp baru kapan saja, selama percakapan belum diambil oleh agen manusia.
                  </p>
                </button>

                <button
                  type="button"
                  onclick={() => (aiAgentConfig.triggerMode = 'OUT_OF_HOURS')}
                  class="p-3.5 rounded-xl border text-left transition cursor-pointer {aiAgentConfig.triggerMode === 'OUT_OF_HOURS'
                    ? 'bg-amber-50/60 dark:bg-amber-950/40 border-amber-500 text-amber-900 dark:text-amber-200 ring-2 ring-amber-500/20'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'}"
                >
                  <div class="flex items-center gap-2 font-bold text-xs mb-1">
                    <Moon class="w-4 h-4 text-amber-600 dark:text-amber-400" />
                    <span>🌙 Hanya di Luar Jam Operasional</span>
                  </div>
                  <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    AI standby saat jam kerja aktif. AI hanya akan otomatis merespons saat kantor sedang tutup sesuai jadwal di atas.
                  </p>
                </button>
              </div>
            </div>

            <!-- Pilihan Mode AI vs Pesan Statis -->
            <div>
              <div class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">Mode Respon Otomatis:</div>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  onclick={() => (aiAgentConfig.mode = 'AI_ASSISTANT')}
                  class="p-4 rounded-xl border text-left transition cursor-pointer {aiAgentConfig.mode === 'AI_ASSISTANT' 
                    ? 'bg-indigo-50/60 dark:bg-indigo-950/40 border-indigo-500 text-indigo-900 dark:text-indigo-200 ring-2 ring-indigo-500/20' 
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'}"
                >
                  <div class="flex items-center gap-2 font-bold text-xs mb-1">
                    <Sparkles class="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span>AI Smart Assistant (Google Gemini)</span>
                  </div>
                  <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    AI berpikir secara cerdas untuk menjawab FAQ, deskripsi produk, jam buka, dan pertanyaan pelanggan sesuai panduan bisnis Anda.
                  </p>
                </button>

                <button
                  type="button"
                  onclick={() => (aiAgentConfig.mode = 'STATIC_MESSAGE')}
                  class="p-4 rounded-xl border text-left transition cursor-pointer {aiAgentConfig.mode === 'STATIC_MESSAGE' 
                    ? 'bg-indigo-50/60 dark:bg-indigo-950/40 border-indigo-500 text-indigo-900 dark:text-indigo-200 ring-2 ring-indigo-500/20' 
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'}"
                >
                  <div class="flex items-center gap-2 font-bold text-xs mb-1">
                    <MessageSquare class="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span>Pesan Teks Otomatis Statis</span>
                  </div>
                  <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Mengirim satu pesan pemberitahuan tetap bahwa kantor sedang tutup dan akan membalas di jam kerja berikutnya.
                  </p>
                </button>
              </div>
            </div>

            <!-- Jika Mode AI ASSISTANT: Prompt & Knowledge Base -->
            {#if aiAgentConfig.mode === 'AI_ASSISTANT'}
              <div class="space-y-4">
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label for="ai_model" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Model AI</label>
                    <select
                      id="ai_model"
                      bind:value={aiAgentConfig.model}
                      class="ui-input"
                    >
                      <option value="gemini-3.5-flash-lite">Google Gemini 3.5 Flash-Lite (Terbaru - Disarankan)</option>
                      <option value="gemini-3.1-flash-lite">Google Gemini 3.1 Flash-Lite (Cadangan)</option>
                    </select>
                  </div>

                  <div>
                    <label for="gemini_key" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Gemini API Key <span class="text-slate-400 font-normal">(Opsional — dapat dibuat gratis di aistudio.google.com)</span>
                    </label>
                    <input
                      id="gemini_key"
                      type="password"
                      bind:value={aiAgentConfig.apiKey}
                      placeholder="AIzaSy... (Biarkan kosong jika sudah diatur di server)"
                      class="ui-input font-mono"
                    />
                  </div>
                </div>

                <!-- Preset Templates Bar -->
                <div class="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div class="flex items-center justify-between">
                    <div class="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <Wand2 class="w-4 h-4 text-indigo-500" />
                      <span>Template Prompt & Keahlian Khusus (Skills):</span>
                    </div>
                    <span class="text-[11px] text-slate-400 font-medium hidden sm:inline">Pilih salah satu untuk menerapkan format standar</span>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    {#each Object.entries(promptPresets) as [key, preset]}
                      <button
                        type="button"
                        onclick={() => applyPreset(key)}
                        class="p-2.5 rounded-xl border text-left transition cursor-pointer hover:scale-[1.02] active:scale-[0.98] {appliedPresetKey === key 
                          ? 'bg-emerald-500/15 border-emerald-500 text-emerald-900 dark:text-emerald-300 ring-2 ring-emerald-500/20' 
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-indigo-400 text-slate-700 dark:text-slate-300'}"
                      >
                        <div class="flex items-center justify-between mb-1">
                          <span class="font-bold text-[11px] truncate">{preset.title}</span>
                          {#if appliedPresetKey === key}
                            <span class="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-0.5">
                              <Check class="w-3 h-3" /> Diterapkan
                            </span>
                          {:else}
                            <span class="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-500">{preset.badge}</span>
                          {/if}
                        </div>
                        <p class="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                          {preset.desc}
                        </p>
                      </button>
                    {/each}
                  </div>
                </div>

                <div>
                  <div class="flex items-center justify-between mb-1">
                    <label for="sys_prompt" class="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Panduan Bisnis, FAQ, Aturan & Keahlian AI (Knowledge Base):
                    </label>
                    <span class="text-[11px] text-slate-400">Gunakan Bahasa Indonesia</span>
                  </div>
                  <textarea
                    id="sys_prompt"
                    rows="8"
                    bind:value={aiAgentConfig.systemPrompt}
                    placeholder="Tulis informasi perusahaan Anda di sini agar AI dapat menjawab dengan akurat..."
                    class="ui-input font-mono leading-relaxed"
                  ></textarea>
                </div>

                <!-- 📖 Collapsible Documentation & Prompting Cheatsheet -->
                <div class="rounded-xl border border-indigo-200/80 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 overflow-hidden">
                  <button
                    type="button"
                    onclick={() => (showPromptGuide = !showPromptGuide)}
                    class="w-full p-3.5 flex items-center justify-between text-left hover:bg-indigo-100/40 dark:hover:bg-indigo-950/40 transition cursor-pointer"
                  >
                    <div class="flex items-center gap-2 text-xs font-bold text-indigo-950 dark:text-indigo-200">
                      <BookOpen class="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>💡 Panduan & Cara Menulis Prompt (Logic & Skills) AI WhatsApp</span>
                    </div>
                    <div class="flex items-center gap-1.5 text-xs text-indigo-600 dark:text-indigo-400 font-semibold">
                      <span>{showPromptGuide ? 'Tutup Panduan' : 'Buka Panduan & Contoh'}</span>
                      {#if showPromptGuide}
                        <ChevronUp class="w-4 h-4" />
                      {:else}
                        <ChevronDown class="w-4 h-4" />
                      {/if}
                    </div>
                  </button>

                  {#if showPromptGuide}
                    <div class="p-4 border-t border-indigo-200/60 dark:border-indigo-900/40 text-xs space-y-4 text-slate-700 dark:text-slate-300 animate-in fade-in duration-200">
                      <!-- 4 Kunci Utama -->
                      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                          <span class="font-bold text-indigo-600 dark:text-indigo-400 text-xs">1. Identitas & Peran (Role)</span>
                          <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            Beri tahu AI siapa dirinya (contoh: <em>"Anda adalah asisten WhatsApp resmi Toko ABC yang ramah dan solutif"</em>).
                          </p>
                        </div>
                        <div class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                          <span class="font-bold text-indigo-600 dark:text-indigo-400 text-xs">2. Informasi & FAQ (Knowledge Base)</span>
                          <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            Tuliskan fakta penting: jam kerja, daftar layanan/produk, harga, alamat, dan pertanyaan yang sering diajukan pelanggan.
                          </p>
                        </div>
                        <div class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                          <span class="font-bold text-indigo-600 dark:text-indigo-400 text-xs">3. Logika & Kondisi Khusus (Skills)</span>
                          <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            Gunakan aturan <strong>"Jika X maka lakukan Y"</strong> (contoh: <em>"Jika pelanggan bertanya ongkir, minta sebutkan Kecamatan & Kota"</em>).
                          </p>
                        </div>
                        <div class="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
                          <span class="font-bold text-indigo-600 dark:text-indigo-400 text-xs">4. Batasan & Eskalasi (Safety)</span>
                          <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            Tentukan kapan AI harus mengarahkan ke agen manusia (contoh: <em>"Jika komplain rusak, minta foto dan nomor pesanan"</em>).
                          </p>
                        </div>
                      </div>

                      <!-- Struktur Formula Prompt -->
                      <div class="p-3 rounded-xl bg-slate-950 text-slate-100 font-mono text-[11px] space-y-1 overflow-x-auto">
                        <div class="text-slate-400 font-sans font-bold text-[11px] uppercase tracking-wider mb-1">Formula Struktur Prompt Rekomendasi:</div>
                        <div class="text-emerald-400"># 1. PERAN</div>
                        <div>Anda adalah customer service AI resmi dari [Nama Bisnis].</div>
                        <div class="text-emerald-400 mt-2"># 2. INFORMASI PERUSAHAAN</div>
                        <div>- Layanan / Produk: [Jelaskan produk & harga]</div>
                        <div>- Jam Buka: [Senin-Jumat 08:00-17:00]</div>
                        <div class="text-emerald-400 mt-2"># 3. LOGIKA & KEAHLIAN (SKILLS)</div>
                        <div>1. Jika pelanggan tanya A: Jawab dengan langkah B</div>
                        <div>2. Jika pelanggan minta bicara manusia: Katakan pesan telah dicatat untuk ditangani agen saat jam kerja</div>
                        <div class="text-emerald-400 mt-2"># 4. GAYA PENULISAN</div>
                        <div>- Maksimal 2-3 paragraf, gunakan bahasa Indonesia sopan dan ramah.</div>
                      </div>
                    </div>
                  {/if}
                </div>
              </div>
            {:else}
              <!-- Jika Mode STATIC MESSAGE -->
              <div>
                <label for="static_msg" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Isi Pesan Otomatis di Luar Jam Operasional:
                </label>
                <textarea
                  id="static_msg"
                  rows="4"
                  bind:value={aiAgentConfig.staticMessage}
                  placeholder="Halo! Layanan kami saat ini sedang berada di luar jam operasional..."
                  class="ui-input"
                ></textarea>
              </div>
            {/if}
          </div>
        {/if}

        <div class="flex items-center justify-between pt-2">
          <div>
            {#if hoursAiSuccessMsg}
              <span class="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 animate-in fade-in">
                <CheckCircle2 class="w-4 h-4" />
                {hoursAiSuccessMsg}
              </span>
            {:else if hoursAiErrorMsg}
              <span class="text-xs font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1.5 animate-in fade-in">
                <AlertCircle class="w-4 h-4" />
                {hoursAiErrorMsg}
              </span>
            {/if}
          </div>

          <button
            type="button"
            onclick={saveOperatingHoursSettings}
            disabled={isSavingHoursAi}
            class="py-2.5 px-6 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center gap-2 shadow-md shadow-indigo-600/30 transition cursor-pointer disabled:opacity-60"
          >
            <Save class="w-4 h-4 {isSavingHoursAi ? 'animate-spin' : ''}" />
            <span>{isSavingHoursAi ? 'Menyimpan...' : 'Simpan Pengaturan Jam & AI'}</span>
          </button>
        </div>
      </div>
    </form>

    <!-- 3. Card Simulasi & Uji Coba Chat AI Langsung (Live AI Simulator) -->
    {#if aiAgentConfig.enabled && aiAgentConfig.mode === 'AI_ASSISTANT'}
      <div class="ui-card p-6 space-y-4">
        <div class="flex items-center gap-2.5">
          <Sparkles class="w-4 h-4 text-indigo-500" />
          <h3 class="text-sm font-bold text-slate-900 dark:text-white">Simulasi & Uji Coba Respon AI</h3>
        </div>
        <p class="text-xs text-slate-500 dark:text-slate-400">
          Ketik pesan uji coba untuk melihat bagaimana AI akan membalas pertanyaan pelanggan berdasarkan panduan bisnis di atas:
        </p>

        <div class="flex items-center gap-2">
          <input
            type="text"
            bind:value={aiTestUserMessage}
            placeholder="Ketik pertanyaan uji coba, misal: 'Halo, kantor buka jam berapa ya?'"
            class="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
          />
          <button
            type="button"
            onclick={testAiResponse}
            disabled={isTestingAi}
            class="py-2.5 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs flex items-center gap-2 shadow-sm shadow-indigo-500/20 transition cursor-pointer disabled:opacity-60 shrink-0"
          >
            <Send class="w-3.5 h-3.5 {isTestingAi ? 'animate-spin' : ''}" />
            <span>{isTestingAi ? 'Memproses AI...' : 'Uji Respon AI'}</span>
          </button>
        </div>

        {#if aiTestResponse}
          <div class="p-4 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 space-y-1.5 animate-in fade-in">
            <div class="flex items-center gap-1.5 text-indigo-700 dark:text-indigo-300 font-bold text-xs">
              <Bot class="w-3.5 h-3.5" />
              <span>Hasil Balasan AI:</span>
            </div>
            <div class="text-xs text-slate-800 dark:text-slate-200 leading-relaxed font-sans">
              {@html formatWhatsAppMarkdown(aiTestResponse)}
            </div>
          </div>
        {/if}

        {#if aiTestError}
          <div class="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 font-semibold">
            ❌ {aiTestError}
          </div>
        {/if}
      </div>
    {/if}

  <!-- ══════════════════════════════════════════════════════════════ -->
  <!-- TAB CONTENT 3: KAPASITAS & SLA SETTINGS                      -->
  <!-- ══════════════════════════════════════════════════════════════ -->
  {:else if mainSettingsTab === 'OPERATIONS'}
    {#if operationsSuccessMsg}
      <Alert tone="success" message={operationsSuccessMsg} />
    {/if}

    {#if operationsErrorMsg}
      <Alert tone="error" message={operationsErrorMsg} />
    {/if}

    <div class="ui-card p-6 space-y-6">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
          <Sliders class="w-5 h-5" />
        </div>
        <div>
          <h3 class="text-sm font-bold text-slate-900 dark:text-white">Pengaturan Kapasitas Beban Kerja & Batas SLA</h3>
          <p class="text-xs text-slate-500 dark:text-slate-400">Atur batas maksimal obrolan aktif per agen dan otomatisasi penyelesaian tiket kedaluwarsa</p>
        </div>
      </div>

      <form onsubmit={saveOperationsSettings} class="space-y-4">
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label for="max_c_op" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Maksimal Chat per Agen</label>
            <input id="max_c_op" type="number" min="1" max="50" bind:value={maxChatsPerAgent} class="ui-input" required />
            <p class="text-[11px] text-slate-500 mt-1">Jika mencapai batas, chat masuk dialihkan ke Antrean.</p>
          </div>

          <div>
            <label for="auto_r_op" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Auto-Resolve Inactivity (Jam)</label>
            <input id="auto_r_op" type="number" min="1" max="72" bind:value={autoResolveHours} class="ui-input" required />
            <p class="text-[11px] text-slate-500 mt-1">Tutup tiket otomatis jika pelanggan tidak merespons.</p>
          </div>

          <div>
            <label for="care_w_op" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Customer Care Window (Jam)</label>
            <input id="care_w_op" type="number" min="1" max="72" bind:value={careWindowHours} class="ui-input" required />
            <p class="text-[11px] text-slate-500 mt-1">Masa aktif sesi Meta (standar 24 jam).</p>
          </div>
        </div>

        <!-- Distribusi Chat -->
        <div class="border-t border-slate-100 dark:border-slate-800 pt-5 space-y-4">
          <div>
            <h4 class="text-sm font-bold text-slate-900 dark:text-white">Distribusi Chat ke Agen</h4>
            <p class="text-xs text-slate-500 dark:text-slate-400">Atur bagaimana chat baru dibagikan dan apa yang boleh dilakukan agen sendiri.</p>
          </div>

          <fieldset class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <legend class="sr-only">Mode distribusi</legend>
            <label class="flex gap-3 p-3 rounded-xl border cursor-pointer {assignMode === 'AUTO' ? 'border-emerald-500 bg-emerald-500/5' : 'border-slate-200 dark:border-slate-700'}">
              <input type="radio" name="assign_mode" value="AUTO" bind:group={assignMode} class="mt-0.5" />
              <span>
                <span class="block text-xs font-semibold text-slate-800 dark:text-slate-200">Otomatis</span>
                <span class="block text-[11px] text-slate-500">Chat baru langsung diberikan ke agen online dengan chat aktif paling sedikit (maksimal sesuai batas di atas).</span>
              </span>
            </label>
            <label class="flex gap-3 p-3 rounded-xl border cursor-pointer {assignMode === 'MANUAL' ? 'border-emerald-500 bg-emerald-500/5' : 'border-slate-200 dark:border-slate-700'}">
              <input type="radio" name="assign_mode" value="MANUAL" bind:group={assignMode} class="mt-0.5" />
              <span>
                <span class="block text-xs font-semibold text-slate-800 dark:text-slate-200">Manual</span>
                <span class="block text-[11px] text-slate-500">Chat baru menunggu di Antrean sampai diambil agen atau ditugaskan supervisor.</span>
              </span>
            </label>
          </fieldset>

          <label class="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" bind:checked={agentCanTakeUnassigned} class="mt-0.5" />
            <span>
              <span class="block text-xs font-semibold text-slate-800 dark:text-slate-200">Agen boleh mengambil chat dari antrean</span>
              <span class="block text-[11px] text-slate-500">Lewat tombol "Ambil" atau langsung membalas. Jika mati, hanya supervisor/admin yang menugaskan chat.</span>
            </span>
          </label>

          <label class="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" bind:checked={agentCanTransfer} class="mt-0.5" />
            <span>
              <span class="block text-xs font-semibold text-slate-800 dark:text-slate-200">Agen boleh memindahkan chat ke agen lain</span>
              <span class="block text-[11px] text-slate-500">Agen bisa menyerahkan chat yang ia pegang ke rekan lain.</span>
            </span>
          </label>

          <div class="max-w-xs">
            <label for="idle_op" class="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Pindahkan chat jika tidak dibalas</label>
            <select id="idle_op" bind:value={idleReassignMinutes} class="ui-input">
              {#each IDLE_OPTIONS as m}
                <option value={m}>{m === 0 ? 'Nonaktif' : `Setelah ${m} menit`}</option>
              {/each}
            </select>
            <p class="text-[11px] text-slate-500 mt-1">
              Pelanggan menunggu lebih lama dari ini → chat dipindah ke agen online lain (mode Otomatis) atau kembali ke Antrean (mode Manual). Maksimal 3 kali sampai ada yang membalas.
            </p>
          </div>
        </div>

        <div class="flex justify-end pt-2">
          <button type="submit" disabled={isSavingOperations} class="py-2.5 px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-2 shadow-md transition cursor-pointer">
            <Save class="w-4 h-4" />
            {isSavingOperations ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
        </div>
      </form>
    </div>
  {/if}
  {/if}
</div>

<ChangeNumberWizard
  open={showChangeNumber}
  currentNumber={channelStore.channel?.displayPhoneNumber || ''}
  onclose={() => (showChangeNumber = false)}
  onchanged={handleNumberChanged}
/>
