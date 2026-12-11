// Readable text for inbound WhatsApp messages that carry no downloadable media
// (pure function, unit-tested). Media types (image, video, audio, document, sticker)
// are handled by the webhook processor because they need a download.

export interface InboundDescription {
  /** Text shown in the Inbox / conversation preview */
  body: string;
  /** Treat like a typed message: may trigger the chatbot keyword menu / AI */
  textLike: boolean;
  /** Not worth opening a new ticket for (e.g. a reaction to an old message) */
  onlyInActiveConversation: boolean;
}

const clip = (s: unknown, n = 300) => String(s ?? '').trim().slice(0, n);

export function describeInbound(msg: any): InboundDescription {
  const type = String(msg?.type || '').toLowerCase();
  switch (type) {
    case 'text':
      return { body: String(msg?.text?.body ?? ''), textLike: true, onlyInActiveConversation: false };

    // Customer tapped a quick-reply button of a template (e.g. a broadcast)
    case 'button':
      return { body: clip(msg?.button?.text || msg?.button?.payload) || '[Tombol]', textLike: true, onlyInActiveConversation: false };

    // Customer picked a reply button / list row of an interactive message
    case 'interactive': {
      const i = msg?.interactive || {};
      const picked = i.button_reply || i.list_reply;
      if (picked) {
        const title = clip(picked.title);
        const desc = clip(picked.description, 200);
        return { body: desc ? `${title} — ${desc}` : title || '[Pilihan]', textLike: true, onlyInActiveConversation: false };
      }
      if (i.nfm_reply) return { body: '[Formulir WhatsApp dikirim]', textLike: false, onlyInActiveConversation: false };
      return { body: '[Pesan interaktif]', textLike: false, onlyInActiveConversation: false };
    }

    case 'location': {
      const l = msg?.location || {};
      const lat = Number(l.latitude);
      const lng = Number(l.longitude);
      const place = [clip(l.name, 120), clip(l.address, 200)].filter(Boolean).join(', ');
      const map = Number.isFinite(lat) && Number.isFinite(lng) ? `https://maps.google.com/?q=${lat},${lng}` : '';
      return { body: ['📍 Lokasi', place, map].filter(Boolean).join('\n'), textLike: false, onlyInActiveConversation: false };
    }

    case 'contacts': {
      const list: any[] = Array.isArray(msg?.contacts) ? msg.contacts : [];
      const lines = list.slice(0, 5).map((c) => {
        const name = clip(c?.name?.formatted_name || c?.name?.first_name, 80) || 'Tanpa nama';
        const phones = (Array.isArray(c?.phones) ? c.phones : []).map((p: any) => clip(p?.phone || p?.wa_id, 30)).filter(Boolean);
        return `• ${name}${phones.length ? ` (${phones.join(', ')})` : ''}`;
      });
      return { body: ['👤 Kartu kontak', ...lines].join('\n'), textLike: false, onlyInActiveConversation: false };
    }

    case 'reaction': {
      const emoji = clip(msg?.reaction?.emoji, 16);
      return {
        body: emoji ? `Bereaksi ${emoji} pada pesan` : 'Menghapus reaksi',
        textLike: false,
        onlyInActiveConversation: true,
      };
    }

    case 'order':
      return { body: `🛒 Pesanan katalog (${(msg?.order?.product_items || []).length} item)`, textLike: false, onlyInActiveConversation: false };

    case 'unsupported':
      return describeUnsupported(msg);

    default:
      return { body: `[${type.toUpperCase() || 'PESAN'}]`, textLike: false, onlyInActiveConversation: false };
  }
}

/**
 * Meta delivers some WhatsApp features as type "unsupported" (code 131051) without their content:
 * edits, polls, pins, view-once media, GIFs, … Say what the customer did, in plain words, and that
 * the content is only visible on the phone — instead of a generic "not supported" error.
 */
const UNSUPPORTED_LABELS: Record<string, { text: string; quiet?: boolean }> = {
  edit: { text: '✏️ Pelanggan mengedit pesan sebelumnya (isi editan tidak dikirim WhatsApp ke CRM)', quiet: true },
  revoke: { text: '🗑️ Pelanggan menghapus pesan', quiet: true },
  pin: { text: '📌 Pelanggan menyematkan pesan', quiet: true },
  keep_in_chat: { text: '🔖 Pelanggan menyimpan pesan di chat', quiet: true },
  poll_creation: { text: '📊 Pelanggan mengirim polling (hanya bisa dilihat di HP)' },
  poll: { text: '📊 Pelanggan mengirim polling (hanya bisa dilihat di HP)' },
  poll_update: { text: '📊 Pelanggan memilih di polling', quiet: true },
  view_once: { text: '👁️ Pelanggan mengirim media sekali lihat (tidak bisa dibuka di CRM)' },
  gif: { text: '🎞️ Pelanggan mengirim GIF (hanya bisa dilihat di HP)' },
  group_invite: { text: '👥 Pelanggan mengirim undangan grup (hanya bisa dilihat di HP)' },
  event: { text: '📅 Pelanggan mengirim acara/undangan (hanya bisa dilihat di HP)' },
  event_creation: { text: '📅 Pelanggan mengirim acara/undangan (hanya bisa dilihat di HP)' },
  live_location: { text: '📍 Pelanggan membagikan lokasi terkini (hanya bisa dilihat di HP)' },
  link_preview: { text: '🔗 Pelanggan mengirim tautan dengan pratinjau (hanya bisa dilihat di HP)' },
  image: { text: '🖼️ Pelanggan mengirim gambar yang tidak bisa diteruskan WhatsApp ke CRM — minta kirim ulang' },
  interactive: { text: '🔘 Pelanggan menekan tombol/pesan interaktif yang tidak bisa dibaca CRM' },
};

export function describeUnsupported(msg: any): InboundDescription {
  const sub = String(msg?.unsupported?.type || '').toLowerCase();
  const code = Number(msg?.errors?.[0]?.code);
  const known = UNSUPPORTED_LABELS[sub];
  if (known) return { body: known.text, textLike: false, onlyInActiveConversation: !!known.quiet };
  if (code === 131060) {
    return {
      body: '⏳ Pesan pelanggan belum tersedia dari WhatsApp — lihat di HP atau minta pelanggan mengirim ulang',
      textLike: false,
      onlyInActiveConversation: false,
    };
  }
  return {
    body: '📱 Pelanggan mengirim jenis pesan yang tidak diteruskan WhatsApp ke CRM (mis. polling, pesan sekali lihat, atau pesan yang diedit) — lihat di HP atau minta pelanggan mengirim ulang sebagai teks',
    textLike: false,
    onlyInActiveConversation: false,
  };
}

/** File extension for a downloaded media MIME type (specific types before generic ones). */
export function extensionForMime(mime: string): string {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  const table: [string, string][] = [
    ['image/jpeg', 'jpg'],
    ['image/jpg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['image/gif', 'gif'],
    ['audio/mp4', 'm4a'],
    ['audio/aac', 'aac'],
    ['audio/amr', 'amr'],
    ['audio/ogg', 'ogg'],
    ['audio/opus', 'ogg'],
    ['audio/mpeg', 'mp3'],
    ['audio/mp3', 'mp3'],
    ['video/mp4', 'mp4'],
    ['video/3gpp', '3gp'],
    ['application/pdf', 'pdf'],
    ['text/plain', 'txt'],
    ['application/msword', 'doc'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
    ['application/vnd.ms-excel', 'xls'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
    ['application/vnd.ms-powerpoint', 'ppt'],
    ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
  ];
  return table.find(([k]) => m === k)?.[1] || 'bin';
}
