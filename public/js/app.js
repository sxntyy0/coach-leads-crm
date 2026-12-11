(() => {
  'use strict';

  const STORAGE_KEY = 'leadflow_coach_leads_v1';
  const DEMO_FLAG_KEY = 'leadflow_coach_demo_active_v1';
  const NOTIFIED_STORAGE_KEY = 'leadflow_notified_keys_v1';
  const SUPABASE_URL = 'https://jltnwhgoefokwgwpxqrn.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_R8DpT-QdJZOxVUe4dZ22JQ_rFKj5tj9';
  const SUPABASE_REST = `${SUPABASE_URL}/rest/v1/leads`;
  const NOTIFY_MINUTES_BEFORE = 10;

  const STAGE_META = {
    decidido:     { label: 'Decidido',          css: 'stage-decidido' },
    enero:        { label: '❄ Enero',           css: 'stage-enero' },
    no_llamado:   { label: 'No se pudo llamar', css: 'stage-no_llamado' },
    // Compatibilidad con leads antiguos si existieran en la BD
    entusiasmado: { label: 'Decidido',          css: 'stage-decidido' },
    seguimiento:  { label: 'Seguimiento',       css: 'stage-seguimiento' },
    recordatorio: { label: 'No se pudo llamar', css: 'stage-no_llamado' },
  };

  const ORIGIN_META = {
    ads:       { label: 'Ads',       css: 'origin-ads' },
    whatsapp:  { label: 'WhatsApp',  css: 'origin-whatsapp' },
    instagram: { label: 'Instagram', css: 'origin-instagram' },
    otro:      { label: 'Otro',      css: 'origin-otro' },
  };

  // App state
  let leads = [];
  let useCloudApi = false;
  let isSyncing = false;
  let activeTab = 'all';
  let searchQuery = '';
  let filterStage = '';
  let filterSource = '';
  let activeProfileId = null;
  let swRegistration = null;
  let pendingDuplicateSubmission = null;

  // Check-in queue state
  let checkinQueue = [];
  let checkinIndex = 0;

  const $ = (id) => document.getElementById(id);

  // =========================================================
  // UTILITIES
  // =========================================================
  function generateId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'lead_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toLocalDateInput(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function toLocalTimeInput(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  function combineDateTime(dateStr, timeStr) {
    if (!dateStr || !timeStr) return new Date().toISOString();
    const [y, m, d] = dateStr.split('-').map(Number);
    const [hh, mm] = timeStr.split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
  }

  function isSameDay(a, b) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  function formatSchedule(isoStr) {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return 'Sin fecha';
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);

    const timeText = d.toLocaleTimeString('es-ES', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });

    if (isSameDay(d, now)) return `Hoy, ${timeText}`;
    if (isSameDay(d, tomorrow)) return `Mañana, ${timeText}`;
    if (isSameDay(d, yesterday)) return `Ayer, ${timeText}`;

    const dateText = d.toLocaleDateString('es-ES', {
      day: 'numeric',
      month: 'short',
    });
    return `${dateText}, ${timeText}`;
  }

  function formatUSPhone(raw) {
    const trimmed = (raw || '').trim();
    const digits = trimmed.replace(/\D/g, '');
    if (digits.length === 10) {
      return `+1 (${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    if (digits.length === 11 && digits.startsWith('1')) {
      return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
    }
    return trimmed;
  }

  function getPhoneDigitsForLink(phone) {
    const digits = (phone || '').replace(/\D/g, '');
    if (digits.length === 10) return '1' + digits;
    return digits;
  }

  function findDuplicateLeadByPhone(phone, excludeId = '') {
    const rawDigits = (phone || '').replace(/\D/g, '');
    const targetDigits = getPhoneDigitsForLink(phone);
    if (rawDigits.length < 7) return null;
    const targetLast10 = rawDigits.length >= 10 ? rawDigits.slice(-10) : '';

    return (
      leads.find((l) => {
        if (excludeId && l.id === excludeId) return false;
        const lRaw = (l.phone || '').replace(/\D/g, '');
        if (!lRaw) return false;
        if (getPhoneDigitsForLink(l.phone) === targetDigits) return true;
        if (targetLast10 && lRaw.length >= 10 && lRaw.slice(-10) === targetLast10) return true;
        return false;
      }) || null
    );
  }

  let currentInlineDupId = null;

  function updateInlineDuplicateWarning() {
    const warnEl = $('duplicateInlineWarn');
    const bigBanner = $('duplicateBigBanner');
    const phoneInput = $('leadPhone');
    const saveBtn = $('btnSaveLead');
    const isEditing = Boolean($('leadId').value);
    if (!warnEl || !bigBanner) return;

    const currentId = $('leadId').value;
    const dup = findDuplicateLeadByPhone(phoneInput.value, currentId);

    if (!dup) {
      currentInlineDupId = null;
      warnEl.classList.add('hidden');
      warnEl.textContent = '';
      bigBanner.classList.add('hidden');
      phoneInput.classList.remove('input-duplicate');
      saveBtn.textContent = isEditing ? 'Guardar Cambios' : 'Guardar Perfil';
      return;
    }

    currentInlineDupId = dup.id;
    const stage = STAGE_META[dup.stage] || STAGE_META.decidido;
    const origin = ORIGIN_META[dup.source] || ORIGIN_META.otro;

    $('dupBannerDesc').textContent =
      `Ya existe "${dup.name}" con este número (${dup.phone}) — Agendado: ${formatSchedule(dup.scheduledAt)} • ${stage.label} • ${origin.label}. Si continúas, podrás elegir si reemplazarlo o conservar ambos.`;
    bigBanner.classList.remove('hidden');

    warnEl.textContent = `🚨 Número repetido: ya pertenece a ${dup.name} (${stage.label}).`;
    warnEl.classList.remove('hidden');

    phoneInput.classList.add('input-duplicate');
    saveBtn.textContent = '⚠️ Número duplicado — Revisar al guardar';
  }

  function getWhatsAppUrl(lead) {
    const digits = getPhoneDigitsForLink(lead.phone);
    if (!digits) return '#';
    const firstName = (lead.name || '').trim().split(/\s+/)[0] || '';
    const msg = encodeURIComponent(
      `Hi ${firstName}! Checking in about our call — what time works best for you to reschedule?`
    );
    return `https://wa.me/${digits}?text=${msg}`;
  }

  function getInitials(name) {
    const parts = (name || '?').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isLeadOverduePending(lead) {
    if (lead.callStatus !== 'pendiente') return false;
    const t = new Date(lead.scheduledAt).getTime();
    return !Number.isNaN(t) && t <= Date.now();
  }

  function showToast(message) {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 2800);
  }

  function showUndoToast(message, onUndo) {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast toast-undo';
    const text = document.createElement('span');
    text.textContent = message;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-undo-btn';
    btn.textContent = 'Deshacer';
    btn.addEventListener('click', async () => {
      el.remove();
      await onUndo();
    });
    el.appendChild(text);
    el.appendChild(btn);
    container.appendChild(el);
    setTimeout(() => {
      if (el.isConnected) {
        el.style.opacity = '0';
        el.style.transform = 'translateY(6px)';
        el.style.transition = 'all 0.2s ease';
        setTimeout(() => el.remove(), 220);
      }
    }, 12000);
  }

  async function copyToClipboard(text, label = 'Copiado al portapapeles') {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(label);
    }
  }

  // =========================================================
  // SUPABASE CLOUD API + LOCAL FALLBACK PERSISTENCE
  // =========================================================
  function getSupabaseHeaders(extra = {}) {
    const headers = {
      apikey: SUPABASE_KEY,
      'Content-Type': 'application/json',
      ...extra,
    };
    if (SUPABASE_KEY.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${SUPABASE_KEY}`;
    }
    return headers;
  }

  function rowToLead(row) {
    return {
      id: row.id,
      name: row.name,
      scheduledAt: new Date(row.scheduled_at).toISOString(),
      email: row.email || '',
      phone: row.phone,
      source: row.source || 'ads',
      stage: row.stage || 'decidido',
      callStatus: row.call_status || 'pendiente',
      priorityReminder: Boolean(row.priority_reminder),
      notes: row.notes || '',
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : new Date().toISOString(),
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : new Date().toISOString(),
    };
  }

  function safeIsoDate(val) {
    if (!val) return new Date().toISOString();
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }

  function leadToRow(lead) {
    return {
      id: String(lead.id || generateId()),
      name: String(lead.name || 'Sin nombre').trim(),
      scheduled_at: safeIsoDate(lead.scheduledAt || lead.scheduled_at),
      email: String(lead.email || '').trim(),
      phone: String(lead.phone || '').trim(),
      source: String(lead.source || 'ads'),
      stage: String(lead.stage || 'decidido'),
      call_status: String(lead.callStatus || lead.call_status || 'pendiente'),
      priority_reminder: Boolean(lead.priorityReminder ?? lead.priority_reminder ?? false),
      notes: String(lead.notes || '').trim(),
      created_at: safeIsoDate(lead.createdAt || lead.created_at),
      updated_at: new Date().toISOString(),
    };
  }

  function patchToRow(patch) {
    const out = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) out.name = String(patch.name).trim();
    if (patch.scheduledAt !== undefined) out.scheduled_at = new Date(patch.scheduledAt).toISOString();
    if (patch.email !== undefined) out.email = String(patch.email || '').trim();
    if (patch.phone !== undefined) out.phone = String(patch.phone).trim();
    if (patch.source !== undefined) out.source = String(patch.source);
    if (patch.stage !== undefined) out.stage = String(patch.stage);
    if (patch.callStatus !== undefined) out.call_status = String(patch.callStatus);
    if (patch.priorityReminder !== undefined) out.priority_reminder = Boolean(patch.priorityReminder);
    if (patch.notes !== undefined) out.notes = String(patch.notes || '').trim();
    return out;
  }

  function updateSyncBadge(mode, labelOverride = '') {
    const pill = $('btnSyncCloud');
    const label = $('syncLabel');
    pill.classList.remove('is-cloud', 'is-local');

    if (mode === 'cloud') {
      pill.classList.add('is-cloud');
      label.textContent = labelOverride || 'Nube sincronizada';
      pill.title = 'Conectado a Supabase. Clic para actualizar.';
    } else if (mode === 'syncing') {
      pill.classList.add('is-cloud');
      label.textContent = 'Sincronizando...';
    } else {
      pill.classList.add('is-local');
      label.textContent = labelOverride || 'Modo local';
      pill.title = 'Guardando localmente en este navegador.';
    }
  }

  function saveLocalCache() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(leads));
    } catch {
      // Ignore storage quota errors
    }
  }

  function createSampleLeads() {
    const now = new Date();
    const makeRelative = (offsetMinutes) => {
      const d = new Date(now.getTime() + offsetMinutes * 60 * 1000);
      d.setSeconds(0, 0);
      return d.toISOString();
    };

    return [
      {
        id: generateId(),
        isDemo: true,
        name: 'Marcus Johnson',
        scheduledAt: makeRelative(-120),
        email: 'marcus.johnson@gmail.com',
        phone: '+1 (305) 555-0142',
        source: 'ads',
        stage: 'decidido',
        callStatus: 'completada',
        priorityReminder: false,
        notes: 'Dueño de negocio en Miami. Contestó a la hora acordada, muy interesado en el programa de 12 semanas del coach.',
        createdAt: makeRelative(-360),
      },
      {
        id: generateId(),
        isDemo: true,
        name: 'Emily Carter',
        scheduledAt: makeRelative(-75),
        email: 'emily.carter.fit@outlook.com',
        phone: '+1 (512) 555-0198',
        source: 'instagram',
        stage: 'decidido',
        callStatus: 'pendiente',
        priorityReminder: false,
        notes: 'Llegó por DM de Instagram preguntando por mentoría 1 a 1. Vive en Austin, TX. Le interesa empezar este mes.',
        createdAt: makeRelative(-300),
      },
      {
        id: generateId(),
        isDemo: true,
        name: 'Daniel Brooks',
        scheduledAt: makeRelative(-30),
        email: 'dbrooks.tx@gmail.com',
        phone: '+1 (404) 555-0175',
        source: 'whatsapp',
        stage: 'no_llamado',
        callStatus: 'pendiente',
        priorityReminder: false,
        notes: 'Comentó que quería consultar el horario con su esposa antes de confirmar. Muy buen perfil.',
        createdAt: makeRelative(-240),
      },
      {
        id: generateId(),
        isDemo: true,
        name: 'Sophia Ramirez',
        scheduledAt: makeRelative(90),
        email: 'sophia.ramirez@icloud.com',
        phone: '+1 (786) 555-0133',
        source: 'ads',
        stage: 'enero',
        callStatus: 'pendiente',
        priorityReminder: false,
        notes: 'Vio el anuncio en Facebook sobre coaching online. Pidió llamada para resolver dudas de inversión y horarios.',
        createdAt: makeRelative(-180),
      },
    ];
  }

  let lastCloudFetchAt = 0;

  async function fetchCloudLeads(silent = false) {
    if (isSyncing) return useCloudApi;
    isSyncing = true;
    if (!silent) updateSyncBadge('syncing');

    try {
      const res = await fetch(
        `${SUPABASE_REST}?select=*&order=priority_reminder.desc,scheduled_at.asc`,
        {
          method: 'GET',
          headers: getSupabaseHeaders({ Accept: 'application/json' }),
          cache: 'no-store',
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('Invalid payload');

      useCloudApi = true;
      lastCloudFetchAt = Date.now();
      leads = rows.map(rowToLead);
      saveLocalCache();
      updateSyncBadge('cloud');
      return true;
    } catch {
      return false;
    } finally {
      isSyncing = false;
    }
  }

  async function loadLeads() {
    const cloudOk = await fetchCloudLeads(false);
    if (cloudOk) return;

    // Local fallback if offline
    useCloudApi = false;
    updateSyncBadge('local');
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          leads = parsed;
          return;
        }
      } catch {
        // Fallback to sample
      }
    }
    leads = createSampleLeads();
    localStorage.setItem(DEMO_FLAG_KEY, '1');
    saveLocalCache();
  }

  async function createLeadRecord(payload) {
    if (useCloudApi) {
      updateSyncBadge('syncing');
      try {
        const row = leadToRow(payload);
        const res = await fetch(SUPABASE_REST, {
          method: 'POST',
          headers: getSupabaseHeaders({ Prefer: 'return=representation' }),
          body: JSON.stringify(row),
        });
        if (!res.ok) throw new Error('Error al guardar en la nube');
        const createdRows = await res.json();
        const saved = Array.isArray(createdRows) && createdRows[0] ? rowToLead(createdRows[0]) : rowToLead(row);
        leads.unshift(saved);
        saveLocalCache();
        updateSyncBadge('cloud');
        return saved;
      } catch (err) {
        updateSyncBadge('cloud', 'Error al guardar');
        showToast('Error al guardar en la base de datos. Intenta de nuevo.');
        throw err;
      }
    } else {
      const localLead = {
        ...payload,
        id: payload.id || generateId(),
        createdAt: new Date().toISOString(),
      };
      leads.unshift(localLead);
      saveLocalCache();
      return localLead;
    }
  }

  async function updateLead(leadId, patch, toastMsg = '') {
    const idx = leads.findIndex((l) => l.id === leadId);
    if (idx === -1) return;

    const prevLead = leads[idx];
    // Optimistic update
    leads[idx] = { ...prevLead, ...patch };
    saveLocalCache();
    renderAll();

    if (useCloudApi) {
      updateSyncBadge('syncing');
      try {
        const res = await fetch(`${SUPABASE_REST}?id=eq.${encodeURIComponent(leadId)}`, {
          method: 'PATCH',
          headers: getSupabaseHeaders({ Prefer: 'return=representation' }),
          body: JSON.stringify(patchToRow(patch)),
        });
        if (!res.ok) throw new Error('Update failed');
        const updatedRows = await res.json();
        const freshIdx = leads.findIndex((l) => l.id === leadId);
        if (freshIdx !== -1 && Array.isArray(updatedRows) && updatedRows[0]) {
          leads[freshIdx] = rowToLead(updatedRows[0]);
          saveLocalCache();
        }
        updateSyncBadge('cloud');
      } catch {
        const rollbackIdx = leads.findIndex((l) => l.id === leadId);
        if (rollbackIdx !== -1) leads[rollbackIdx] = prevLead;
        renderAll();
        updateSyncBadge('cloud', 'Error al sincronizar');
        showToast('No se pudo guardar el cambio en la nube.');
        return;
      }
    }

    if (toastMsg) showToast(toastMsg);
  }

  async function deleteLeadRecord(leadId) {
    const prevLeads = [...leads];
    leads = leads.filter((l) => l.id !== leadId);
    saveLocalCache();
    renderAll();

    if (useCloudApi) {
      updateSyncBadge('syncing');
      try {
        const res = await fetch(`${SUPABASE_REST}?id=eq.${encodeURIComponent(leadId)}`, {
          method: 'DELETE',
          headers: getSupabaseHeaders(),
        });
        if (!res.ok) throw new Error('Delete failed');
        updateSyncBadge('cloud');
      } catch {
        leads = prevLeads;
        saveLocalCache();
        renderAll();
        updateSyncBadge('cloud', 'Error al eliminar');
        showToast('No se pudo eliminar el contacto en la nube.');
        return false;
      }
    }
    return true;
  }

  // =========================================================
  // RENDERING
  // =========================================================
  function renderHeaderDate() {
    const now = new Date();
    const formatted = now.toLocaleDateString('es-ES', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    });
    $('todayDateLabel').textContent = formatted;
  }

  function renderDemoBanner() {
    const hasDemo = leads.some((l) => l.isDemo);
    $('demoBanner').classList.toggle('hidden', !hasDemo);
  }

  function renderOverdueIndicators() {
    const overdue = leads.filter(isLeadOverduePending);
    const count = overdue.length;
    const badge = $('overdueBadgeCount');
    const bar = $('overdueAlertBar');

    if (count > 0) {
      badge.textContent = count;
      badge.classList.remove('hidden');
      $('overdueAlertText').textContent =
        count === 1
          ? `Tienes 1 lead (${overdue[0].name}) cuya hora ya pasó sin confirmar si hablaron.`
          : `Tienes ${count} leads cuya hora agendada ya pasó sin confirmar si lograron hablar.`;
      bar.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
      bar.classList.add('hidden');
    }
  }

  function renderKpis() {
    const now = new Date();
    const todayCount = leads.filter(
      (l) => l.callStatus !== 'por_agendar' && isSameDay(new Date(l.scheduledAt), now)
    ).length;
    const waitingCount = leads.filter((l) => l.callStatus === 'por_agendar').length;
    const priorityCount = leads.filter((l) => l.priorityReminder || l.callStatus === 'prioritario').length;
    const eneroCount = leads.filter((l) => l.stage === 'enero').length;
    const decididoCount = leads.filter((l) => l.stage === 'decidido').length;
    const completedCount = leads.filter((l) => l.callStatus === 'completada').length;

    $('kpiToday').textContent = todayCount;
    $('kpiWaiting').textContent = waitingCount;
    $('kpiPriority').textContent = priorityCount;
    $('kpiEnero').textContent = eneroCount;
    $('kpiHot').textContent = decididoCount;
    $('kpiCompleted').textContent = completedCount;

    const priorityKpiCard = document.querySelector('.kpi-card-priority');
    if (priorityKpiCard) {
      priorityKpiCard.classList.toggle('has-items', priorityCount > 0);
    }
    const waitingKpiCard = document.querySelector('.kpi-card-waiting');
    if (waitingKpiCard) {
      waitingKpiCard.classList.toggle('has-items', waitingCount > 0);
    }
    const eneroKpiCard = document.querySelector('.kpi-card-enero');
    if (eneroKpiCard) {
      eneroKpiCard.classList.toggle('has-items', eneroCount > 0);
    }
  }

  function renderPrioritySection() {
    const priorityLeads = leads
      .filter((l) => l.priorityReminder || l.callStatus === 'prioritario')
      .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));

    const section = $('prioritySection');
    const grid = $('priorityGrid');

    if (priorityLeads.length === 0) {
      section.classList.add('hidden');
      grid.innerHTML = '';
      return;
    }

    section.classList.remove('hidden');
    $('prioritySectionCount').textContent =
      priorityLeads.length === 1 ? '1 pendiente por reagendar' : `${priorityLeads.length} pendientes por reagendar`;

    grid.innerHTML = priorityLeads
      .map((lead) => {
        const origin = ORIGIN_META[lead.source] || ORIGIN_META.otro;
        return `
          <article class="priority-card" data-lead-id="${lead.id}">
            <div class="priority-card-top">
              <div>
                <div class="priority-card-name" data-action="open-profile" data-id="${lead.id}">
                  ${escapeHtml(lead.name)}
                </div>
                <div class="priority-card-time">
                  Hora perdida: ${escapeHtml(formatSchedule(lead.scheduledAt))} • ${escapeHtml(lead.phone)}
                </div>
              </div>
              <span class="pill ${origin.css}">${origin.label}</span>
            </div>
            ${
              lead.notes
                ? `<p class="priority-card-note">${escapeHtml(lead.notes)}</p>`
                : ''
            }
            <div class="priority-card-actions">
              <a href="${getWhatsAppUrl(lead)}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-xs">WhatsApp</a>
              <button type="button" class="btn btn-primary btn-xs" data-action="quick-reschedule" data-id="${lead.id}">Reagendar</button>
              <button type="button" class="btn btn-success btn-xs" data-action="mark-spoken" data-id="${lead.id}">Ya hablamos</button>
              <button type="button" class="btn btn-outline btn-xs" data-action="open-profile" data-id="${lead.id}">Ver perfil</button>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function getFilteredLeads() {
    const now = new Date();
    const q = searchQuery.trim().toLowerCase();

    return leads
      .filter((lead) => {
        if (activeTab === 'today' && (lead.callStatus === 'por_agendar' || !isSameDay(new Date(lead.scheduledAt), now))) return false;
        if (activeTab === 'waiting' && lead.callStatus !== 'por_agendar') return false;
        if (activeTab === 'enero' && lead.stage !== 'enero') return false;
        if (activeTab === 'pending' && lead.callStatus !== 'pendiente') return false;
        if (activeTab === 'priority' && !(lead.priorityReminder || lead.callStatus === 'prioritario')) return false;
        if (activeTab === 'completed' && lead.callStatus !== 'completada') return false;

        if (filterStage && lead.stage !== filterStage) return false;
        if (filterSource && lead.source !== filterSource) return false;

        if (q) {
          const qDigits = q.replace(/\D/g, '');
          const phoneDigits = (lead.phone || '').replace(/\D/g, '');
          const hay = `${lead.name} ${lead.phone} ${lead.email} ${lead.notes}`.toLowerCase();
          const textMatch = hay.includes(q);
          const digitMatch =
            qDigits.length >= 3 &&
            (phoneDigits.includes(qDigits) ||
              (qDigits.length >= 10 &&
                phoneDigits.length >= 10 &&
                phoneDigits.slice(-10) === qDigits.slice(-10)));
          if (!textMatch && !digitMatch) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const rank = (l) => {
          if (l.priorityReminder || l.callStatus === 'prioritario') return 0;
          if (isLeadOverduePending(l)) return 1;
          if (l.callStatus === 'pendiente') return 2;
          if (l.callStatus === 'por_agendar') return 3;
          return 4;
        };
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        return new Date(a.scheduledAt) - new Date(b.scheduledAt);
      });
  }

  function renderLeadsList() {
    const filtered = getFilteredLeads();
    const grid = $('leadsGrid');
    const empty = $('emptyState');

    const tabTitles = {
      all: 'Todos los Leads',
      today: 'Agenda de Hoy',
      waiting: '⏳ En Espera por Agendar Hora',
      enero: '❄ Lista Especial de Enero (Entrenan en Enero)',
      pending: 'Llamadas Pendientes',
      priority: 'Recordatorios Prioritarios',
      completed: 'Leads Hablados / Contactados',
    };
    $('listTitle').textContent = tabTitles[activeTab] || 'Leads';
    $('leadsCounter').textContent =
      filtered.length === 1 ? '1 perfil' : `${filtered.length} perfiles`;

    if (filtered.length === 0) {
      grid.innerHTML = '';
      empty.classList.remove('hidden');
      return;
    }

    empty.classList.add('hidden');
    const now = new Date();

    grid.innerHTML = filtered
      .map((lead) => {
        const stage = STAGE_META[lead.stage] || STAGE_META.decidido;
        const origin = ORIGIN_META[lead.source] || ORIGIN_META.otro;
        const overdue = isLeadOverduePending(lead);
        const isPriority = lead.priorityReminder || lead.callStatus === 'prioritario';
        const isCompleted = lead.callStatus === 'completada';
        const isWaiting = lead.callStatus === 'por_agendar';
        const isEnero = lead.stage === 'enero';
        const isToday = !isWaiting && isSameDay(new Date(lead.scheduledAt), now);

        let scheduleClass = '';
        let scheduleLabel = formatSchedule(lead.scheduledAt);
        if (isWaiting) {
          scheduleClass = 'is-waiting';
          scheduleLabel = '⏳ Por agendar hora';
        } else if (isCompleted) {
          scheduleClass = 'is-completed';
          scheduleLabel = `✓ ${scheduleLabel}`;
        } else if (overdue || isPriority) {
          scheduleClass = 'is-overdue';
          scheduleLabel = `⏰ ${scheduleLabel}`;
        } else if (isToday) {
          scheduleClass = 'is-today';
        }

        const cardClasses = [
          'lead-card',
          isPriority ? 'is-priority' : '',
          isWaiting ? 'is-waiting' : '',
          isEnero ? 'is-enero' : '',
          overdue ? 'is-overdue' : '',
          isCompleted ? 'is-completed' : '',
        ]
          .filter(Boolean)
          .join(' ');

        return `
          <article class="${cardClasses}" data-lead-id="${lead.id}">
            <div class="lead-card-header">
              <div class="lead-identity" data-action="open-profile" data-id="${lead.id}">
                <div class="avatar">${escapeHtml(getInitials(lead.name))}</div>
                <div style="min-width:0">
                  <h3 class="lead-name">${escapeHtml(lead.name)}</h3>
                  <div class="lead-phone-sub">${escapeHtml(lead.phone)}</div>
                </div>
              </div>
              <span class="schedule-pill ${scheduleClass}">
                ${escapeHtml(scheduleLabel)}
              </span>
            </div>

            <div class="badges-row">
              ${isPriority ? '<span class="priority-pill">★ Recordatorio Prioritario</span>' : ''}
              <span class="pill ${stage.css}">${stage.label}</span>
              <span class="pill ${origin.css}">${origin.label}</span>
              ${isCompleted ? '<span class="pill stage-decidido">Hablado</span>' : ''}
            </div>

            <p class="lead-notes-snippet">
              ${lead.notes ? escapeHtml(lead.notes) : '<span style="color:#94a3b8">Sin notas todavía...</span>'}
            </p>

            <div class="lead-card-footer">
              <div class="lead-footer-left">
                <a href="${getWhatsAppUrl(lead)}" target="_blank" rel="noopener" class="btn btn-whatsapp btn-xs">WhatsApp</a>
                <button type="button" class="btn btn-outline btn-xs" data-action="copy-phone" data-id="${lead.id}">Copiar</button>
              </div>
              <div class="lead-footer-right">
                ${
                  isWaiting
                    ? `<button type="button" class="btn btn-primary btn-xs" data-action="quick-reschedule" data-id="${lead.id}">📅 Agendar</button>`
                    : !isCompleted
                      ? `<button type="button" class="btn btn-ghost btn-xs" data-action="mark-spoken" data-id="${lead.id}" title="Marcar como hablado">✓ Hablado</button>`
                      : ''
                }
                <button type="button" class="btn btn-outline btn-xs" data-action="open-profile" data-id="${lead.id}">Perfil</button>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderAll() {
    renderHeaderDate();
    renderDemoBanner();
    renderOverdueIndicators();
    renderKpis();
    renderPrioritySection();
    renderLeadsList();
  }

  // =========================================================
  // MODALS HELPERS
  // =========================================================
  function openModal(id) {
    $(id).classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
    const anyOpen = document.querySelector('.modal-backdrop:not(.hidden)');
    if (!anyOpen) {
      document.body.style.overflow = '';
    }
  }

  function isAnyModalOpen() {
    return Boolean(document.querySelector('.modal-backdrop:not(.hidden)'));
  }

  // =========================================================
  // CREATE / EDIT LEAD MODAL
  // =========================================================
  function syncNoScheduleFields() {
    const noSchedule = $('leadNoSchedule').checked;
    $('leadDate').required = !noSchedule;
    $('leadTime').required = !noSchedule;
    $('leadDateGroup').classList.toggle('is-disabled-field', noSchedule);
    $('leadTimeGroup').classList.toggle('is-disabled-field', noSchedule);
    $('reqDateMark').classList.toggle('hidden', noSchedule);
    $('reqTimeMark').classList.toggle('hidden', noSchedule);
  }

  function openLeadForm(leadId = null) {
    const form = $('leadForm');
    form.reset();

    if (leadId) {
      const lead = leads.find((l) => l.id === leadId);
      if (!lead) return;
      $('leadFormTitle').textContent = 'Editar Perfil de Lead';
      $('btnSaveLead').textContent = 'Guardar Cambios';
      $('leadId').value = lead.id;
      $('leadName').value = lead.name;
      $('leadNoSchedule').checked = lead.callStatus === 'por_agendar';
      const d = new Date(lead.scheduledAt);
      $('leadDate').value = toLocalDateInput(d);
      $('leadTime').value = toLocalTimeInput(d);
      $('leadPhone').value = lead.phone;
      $('leadEmail').value = lead.email || '';
      $('leadSource').value = lead.source || 'ads';
      const validStages = ['decidido', 'enero', 'no_llamado'];
      $('leadStage').value = validStages.includes(lead.stage) ? lead.stage : 'decidido';
      $('leadNotes').value = lead.notes || '';
      $('btnQuickJanDate').classList.toggle('hidden', $('leadStage').value !== 'enero');
    } else {
      $('leadFormTitle').textContent = 'Nuevo Perfil de Lead';
      $('btnSaveLead').textContent = 'Guardar Perfil';
      $('leadId').value = '';
      $('leadNoSchedule').checked = activeTab === 'waiting';
      const nextHour = new Date();
      nextHour.setMinutes(0, 0, 0);
      nextHour.setHours(nextHour.getHours() + 1);
      $('leadDate').value = toLocalDateInput(nextHour);
      $('leadTime').value = toLocalTimeInput(nextHour);
      $('leadSource').value = 'instagram';
      $('leadStage').value = activeTab === 'enero' ? 'enero' : 'decidido';
      $('btnQuickJanDate').classList.toggle('hidden', $('leadStage').value !== 'enero');
    }

    syncNoScheduleFields();
    openModal('leadFormModal');
    updateInlineDuplicateWarning();
    setTimeout(() => $('leadName').focus(), 40);
  }

  async function saveLeadPayload({ id, name, scheduledAt, noSchedule, phone, email, source, stage, notes }) {
    const saveBtn = $('btnSaveLead');
    saveBtn.disabled = true;

    try {
      if (id) {
        const prev = leads.find((l) => l.id === id);
        if (prev) {
          const scheduleChanged = prev.scheduledAt !== scheduledAt;
          const isFuture = new Date(scheduledAt).getTime() > Date.now();
          let nextStatus = prev.callStatus;
          let nextPriority = prev.priorityReminder;

          if (noSchedule) {
            nextStatus = 'por_agendar';
            nextPriority = false;
          } else if (prev.callStatus === 'por_agendar' || (scheduleChanged && isFuture)) {
            nextStatus = 'pendiente';
            nextPriority = false;
          }

          await updateLead(
            id,
            {
              name,
              scheduledAt,
              phone,
              email,
              source,
              stage,
              notes,
              callStatus: nextStatus,
              priorityReminder: nextPriority,
            },
            `Perfil de ${name} actualizado`
          );
        }
      } else {
        await createLeadRecord({
          name,
          scheduledAt,
          phone,
          email,
          source,
          stage,
          callStatus: noSchedule ? 'por_agendar' : stage === 'no_llamado' ? 'prioritario' : 'pendiente',
          priorityReminder: !noSchedule && stage === 'no_llamado',
          notes,
        });
        showToast(noSchedule ? `${name} guardado en espera por agendar` : `Lead ${name} agendado`);
      }

      closeModal('leadFormModal');
      renderAll();

      if (activeProfileId && activeProfileId === id) {
        openProfileModal(id);
      }
    } finally {
      saveBtn.disabled = false;
    }
  }

  function openDuplicatePhoneModal(existingLead, payload) {
    pendingDuplicateSubmission = { existingLead, payload };
    const stage = STAGE_META[existingLead.stage] || STAGE_META.decidido;
    const origin = ORIGIN_META[existingLead.source] || ORIGIN_META.otro;

    $('dupExistingName').textContent = existingLead.name;
    $('dupExistingMeta').textContent = `${existingLead.phone} • ${formatSchedule(existingLead.scheduledAt)} • ${stage.label} • ${origin.label}`;
    $('dupExistingNotes').textContent = existingLead.notes || 'Sin notas registradas.';
    $('dupKeepNotes').checked = Boolean(existingLead.notes && payload.notes);

    openModal('duplicatePhoneModal');
  }

  async function handleLeadFormSubmit(e) {
    e.preventDefault();
    const id = $('leadId').value;
    const name = $('leadName').value.trim();
    const noSchedule = $('leadNoSchedule').checked;
    const dateVal = $('leadDate').value;
    const timeVal = $('leadTime').value;
    const phone = formatUSPhone($('leadPhone').value);
    const email = $('leadEmail').value.trim();
    const source = $('leadSource').value;
    const stage = $('leadStage').value;
    const notes = $('leadNotes').value.trim();

    if (!name || !phone || (!noSchedule && (!dateVal || !timeVal))) {
      showToast('Completa los campos obligatorios.');
      return;
    }

    const scheduledAt = noSchedule ? new Date().toISOString() : combineDateTime(dateVal, timeVal);
    const payload = { id, name, scheduledAt, noSchedule, phone, email, source, stage, notes };

    // Check for duplicate phone number
    const duplicateLead = findDuplicateLeadByPhone(phone, id);
    if (duplicateLead) {
      openDuplicatePhoneModal(duplicateLead, payload);
      return;
    }

    await saveLeadPayload(payload);
  }

  // =========================================================
  // LEAD PROFILE MODAL
  // =========================================================
  function openProfileModal(leadId, openRescheduleImmediately = false) {
    const lead = leads.find((l) => l.id === leadId);
    if (!lead) return;
    activeProfileId = leadId;

    const stage = STAGE_META[lead.stage] || STAGE_META.decidido;
    const origin = ORIGIN_META[lead.source] || ORIGIN_META.otro;
    const isPriority = lead.priorityReminder || lead.callStatus === 'prioritario';

    $('profileAvatar').textContent = getInitials(lead.name);
    $('profileLeadName').textContent = lead.name;
    $('profilePriorityPill').classList.toggle('hidden', !isPriority);

    $('profileBadges').innerHTML = `
      <span class="pill ${stage.css}">${stage.label}</span>
      <span class="pill ${origin.css}">${origin.label}</span>
    `;

    $('profileWaLink').href = getWhatsAppUrl(lead);
    $('profileTelLink').href = `tel:+${getPhoneDigitsForLink(lead.phone)}`;

    $('profileScheduleText').textContent =
      lead.callStatus === 'por_agendar' ? '⏳ Sin hora todavía' : formatSchedule(lead.scheduledAt);
    const statusLabels = {
      por_agendar: 'En espera por agendar hora',
      pendiente: isLeadOverduePending(lead) ? 'Hora vencida — Pendiente de confirmar' : 'Llamada pendiente',
      prioritario: 'En Recordatorio Prioritario (por reagendar)',
      completada: 'Llamada completada / Ya hablaron',
    };
    $('profileCallStatusText').textContent = statusLabels[lead.callStatus] || 'Pendiente';

    $('profilePhoneText').textContent = lead.phone;
    $('profileEmailText').textContent = lead.email || 'No registrado';
    $('profileSourceText').textContent = origin.label;

    const validStages = ['decidido', 'enero', 'no_llamado'];
    $('profileQuickStage').value = validStages.includes(lead.stage) ? lead.stage : 'decidido';
    $('profileNotesArea').value = lead.notes || '';
    $('notesSavedIndicator').classList.add('hidden');

    const d = new Date(lead.scheduledAt);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    $('profileRescheduleDate').value = toLocalDateInput(d > new Date() ? d : tomorrow);
    $('profileRescheduleTime').value = toLocalTimeInput(d);
    $('profileRescheduleBox').classList.toggle('hidden', !openRescheduleImmediately);

    openModal('leadProfileModal');
  }

  // =========================================================
  // SMART OVERDUE CHECK-IN FLOW ("¿Lograste hablar con X?")
  // =========================================================
  function startCheckinFlow(manualTrigger = false) {
    const overdue = leads
      .filter(isLeadOverduePending)
      .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));

    if (overdue.length === 0) {
      if (manualTrigger) {
        const prioCount = leads.filter((l) => l.priorityReminder || l.callStatus === 'prioritario').length;
        if (prioCount > 0) {
          showToast(`No hay llamadas nuevas vencidas. Tienes ${prioCount} en Recordatorios Prioritarios.`);
        } else {
          showToast('¡Todo al día! No tienes llamadas vencidas pendientes.');
        }
      }
      return;
    }

    checkinQueue = overdue.map((l) => l.id);
    checkinIndex = 0;
    showCurrentCheckinItem();
  }

  function showCurrentCheckinItem() {
    while (checkinIndex < checkinQueue.length) {
      const lead = leads.find((l) => l.id === checkinQueue[checkinIndex]);
      if (lead && isLeadOverduePending(lead)) {
        const stage = STAGE_META[lead.stage] || STAGE_META.decidido;
        const origin = ORIGIN_META[lead.source] || ORIGIN_META.otro;

        $('checkinStepPill').textContent = `Pendiente ${checkinIndex + 1} de ${checkinQueue.length}`;
        $('checkinQuestion').textContent = `¿Lograste hablar con ${lead.name}?`;
        $('checkinScheduledInfo').textContent = `Tenía llamada agendada: ${formatSchedule(lead.scheduledAt)}`;
        $('checkinPhone').textContent = lead.phone;
        $('checkinOrigin').textContent = origin.label;
        $('checkinStage').textContent = stage.label;
        $('checkinNotesPreview').textContent =
          lead.notes || 'Sin notas registradas para este contacto.';

        $('checkinWaBtn').href = getWhatsAppUrl(lead);
        $('checkinQuickNote').value = '';
        $('checkinReschedulePanel').classList.add('hidden');

        const orig = new Date(lead.scheduledAt);
        const suggested = new Date();
        suggested.setDate(suggested.getDate() + 1);
        $('checkinNewDate').value = toLocalDateInput(suggested);
        $('checkinNewTime').value = toLocalTimeInput(orig);

        openModal('checkinModal');
        return;
      }
      checkinIndex++;
    }

    closeModal('checkinModal');
    renderAll();
  }

  function appendQuickNote(existingNotes, quickNote) {
    const trimmed = (quickNote || '').trim();
    if (!trimmed) return existingNotes || '';
    const stamp = new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
    const entry = `[${stamp}] ${trimmed}`;
    return existingNotes ? `${existingNotes}\n${entry}` : entry;
  }

  async function handleCheckinDecision(decision) {
    const leadId = checkinQueue[checkinIndex];
    const lead = leads.find((l) => l.id === leadId);
    if (!lead) {
      checkinIndex++;
      showCurrentCheckinItem();
      return;
    }

    const updatedNotes = appendQuickNote(lead.notes, $('checkinQuickNote').value);

    if (decision === 'priority') {
      await updateLead(leadId, {
        callStatus: 'prioritario',
        priorityReminder: true,
        stage: 'no_llamado',
        notes: updatedNotes,
      });
      showToast(`${lead.name} pasó a Recordatorios Prioritarios`);
      checkinIndex++;
      showCurrentCheckinItem();
    } else if (decision === 'spoken') {
      await updateLead(leadId, {
        callStatus: 'completada',
        priorityReminder: false,
        notes: updatedNotes,
      });
      showToast(`¡Genial! ${lead.name} marcado como hablado`);
      checkinIndex++;
      showCurrentCheckinItem();
    } else if (decision === 'reschedule') {
      const newDate = $('checkinNewDate').value;
      const newTime = $('checkinNewTime').value;
      if (!newDate || !newTime) {
        showToast('Selecciona la nueva fecha y hora.');
        return;
      }
      const newIso = combineDateTime(newDate, newTime);
      await updateLead(leadId, {
        scheduledAt: newIso,
        callStatus: 'pendiente',
        priorityReminder: false,
        stage: lead.stage === 'no_llamado' ? 'decidido' : lead.stage,
        notes: updatedNotes,
      });
      showToast(`${lead.name} reagendado para ${formatSchedule(newIso)}`);
      checkinIndex++;
      showCurrentCheckinItem();
    }
  }

  // =========================================================
  // NOTIFICATIONS 10 MIN BEFORE (PC + PHONE PWA) & ICS ALARM
  // =========================================================
  function getNotifiedKeys() {
    try {
      const parsed = JSON.parse(localStorage.getItem(NOTIFIED_STORAGE_KEY) || '[]');
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  }

  function markNotifiedKey(key) {
    const set = getNotifiedKeys();
    set.add(key);
    const arr = Array.from(set).slice(-200);
    try {
      localStorage.setItem(NOTIFIED_STORAGE_KEY, JSON.stringify(arr));
    } catch {
      // Ignore
    }
  }

  function playNotificationSound() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const notes = [880, 1174.66]; // A5 -> D6 chime
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.14);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.14 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.14);
        osc.stop(now + idx * 0.14 + 0.34);
      });
    } catch {
      // Audio might be blocked before user interaction
    }
  }

  async function registerServiceWorker() {
    if (!('serviceWorker' in navigator) || window.location.protocol === 'file:') return;
    try {
      swRegistration = await navigator.serviceWorker.register('/sw.js');
      navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'OPEN_LEAD_PROFILE' && event.data.leadId) {
          openProfileModal(event.data.leadId);
        }
      });
    } catch {
      // Service worker optional fallback
    }
  }

  function updateNotificationUI() {
    const supported = 'Notification' in window;
    const perm = supported ? Notification.permission : 'unsupported';
    const dot = $('notifActiveDot');
    const card = $('notifStatusCard');
    const title = $('notifStatusTitle');
    const desc = $('notifStatusDesc');
    const btnEnable = $('btnEnableNotifications');

    card.classList.remove('is-enabled', 'is-denied');

    if (!supported) {
      dot.classList.add('hidden');
      card.classList.add('is-denied');
      title.textContent = 'Estado: Navegador sin soporte directo';
      desc.textContent = 'En iPhone recuerda abrir la página con "Agregar a pantalla de inicio" o usar el botón ⏰ Alarma Calendario en cada lead.';
      btnEnable.classList.add('hidden');
      return;
    }

    if (perm === 'granted') {
      dot.classList.remove('hidden');
      card.classList.add('is-enabled');
      title.textContent = 'Estado: Activadas en este dispositivo ✓';
      desc.textContent = 'Te avisaremos automáticamente 10 minutos antes de cada lead agendado (con sonido y notificación nativa).';
      btnEnable.classList.add('hidden');
    } else if (perm === 'denied') {
      dot.classList.add('hidden');
      card.classList.add('is-denied');
      title.textContent = 'Estado: Bloqueadas por el navegador';
      desc.textContent = 'Habilita las notificaciones para este sitio en el candado de la barra de direcciones (o ajustes del navegador) y recarga.';
      btnEnable.classList.remove('hidden');
    } else {
      dot.classList.add('hidden');
      title.textContent = 'Estado: Pendiente de activar';
      desc.textContent = 'Actívalas para recibir un aviso automático 10 minutos antes de cada llamada en tu PC o teléfono.';
      btnEnable.classList.remove('hidden');
    }
  }

  async function fireDeviceNotification(title, body, leadId = null) {
    playNotificationSound();
    showToast(`${title} — ${body}`);

    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    const options = {
      body,
      icon: '/icon.svg',
      badge: '/icon.svg',
      tag: leadId ? `leadflow-${leadId}` : 'leadflow-test',
      renotify: true,
      requireInteraction: true,
      data: { leadId },
    };

    try {
      if (swRegistration && swRegistration.showNotification) {
        await swRegistration.showNotification(title, options);
        return;
      }
      const n = new Notification(title, options);
      n.onclick = () => {
        window.focus();
        if (leadId) openProfileModal(leadId);
        n.close();
      };
    } catch {
      // Fallback already shown via toast + chime
    }
  }

  function checkUpcomingLeadNotifications() {
    const now = Date.now();
    const notified = getNotifiedKeys();

    for (const lead of leads) {
      if (lead.callStatus !== 'pendiente') continue;
      const targetMs = new Date(lead.scheduledAt).getTime();
      if (Number.isNaN(targetMs)) continue;

      const diffMs = targetMs - now;
      const diffMin = diffMs / 60000;

      // Trigger when lead is between 0 and 10 minutes away
      if (diffMin > 0 && diffMin <= NOTIFY_MINUTES_BEFORE) {
        const key = `${lead.id}_${lead.scheduledAt}`;
        if (notified.has(key)) continue;

        markNotifiedKey(key);
        const minsRounded = Math.max(1, Math.round(diffMin));
        const origin = ORIGIN_META[lead.source] || ORIGIN_META.otro;
        const timeStr = new Date(lead.scheduledAt).toLocaleTimeString('es-ES', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        });

        fireDeviceNotification(
          `⏰ En ${minsRounded} min tienes un lead con ${lead.name}`,
          `Hora: ${timeStr} • ${lead.phone} • ${origin.label}`,
          lead.id
        );
      }
    }
  }

  async function requestNotificationPermission() {
    if (!('Notification' in window)) {
      showToast('Usa "Agregar a pantalla de inicio" en iPhone o el botón Alarma Calendario.');
      return;
    }
    const result = await Notification.requestPermission();
    updateNotificationUI();
    if (result === 'granted') {
      await fireDeviceNotification(
        '🔔 Alertas activadas en LeadFlow Coach',
        'Te avisaremos 10 minutos antes de cada lead agendado.'
      );
      checkUpcomingLeadNotifications();
    } else {
      showToast('No se otorgó permiso de notificaciones.');
    }
  }

  function downloadLeadCalendarAlarm(lead) {
    const start = new Date(lead.scheduledAt);
    if (Number.isNaN(start.getTime())) {
      showToast('Este lead no tiene fecha válida.');
      return;
    }
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    const fmt = (d) =>
      d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const esc = (s) =>
      String(s || '')
        .replace(/\\/g, '\\\\')
        .replace(/\n/g, '\\n')
        .replace(/,/g, '\\,')
        .replace(/;/g, '\\;');

    const origin = ORIGIN_META[lead.source] || ORIGIN_META.otro;
    const desc = `Teléfono: ${lead.phone}\\nOrigen: ${origin.label}\\nNotas: ${lead.notes || 'Sin notas'}`;

    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//LeadFlow Coach//ES',
      'BEGIN:VEVENT',
      `UID:${lead.id}@leadflow-coach`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(end)}`,
      `SUMMARY:Llamada Lead: ${esc(lead.name)}`,
      `DESCRIPTION:${esc(desc)}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:En 10 minutos tienes un lead con ${esc(lead.name)}`,
      'TRIGGER:-PT10M',
      'END:VALARM',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lead-${(lead.name || 'contacto').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Alarma de calendario (10 min antes) descargada para ${lead.name}`);
  }

  // =========================================================
  // BACKUP (EXPORT / IMPORT JSON)
  // =========================================================
  function exportBackup() {
    const blob = new Blob([JSON.stringify(leads, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leads-coach-respaldo-${toLocalDateInput(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Respaldo descargado');
  }

  function importBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.leads)
            ? parsed.leads
            : null;
        if (!list) throw new Error('El archivo no contiene una lista de leads.');

        // Deduplicate by id and sanitize rows
        const byId = new Map();
        for (const item of list) {
          if (!item || (!item.name && !item.phone)) continue;
          const row = leadToRow(item);
          byId.set(row.id, row);
        }
        const validRows = Array.from(byId.values());
        if (validRows.length === 0) {
          throw new Error('El archivo no tiene leads válidos para importar.');
        }

        if (useCloudApi) {
          updateSyncBadge('syncing');
          const res = await fetch(`${SUPABASE_REST}?on_conflict=id`, {
            method: 'POST',
            headers: getSupabaseHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
            body: JSON.stringify(validRows),
          });
          if (!res.ok) {
            const errText = await res.text();
            console.error('Supabase import error:', res.status, errText);
            throw new Error(`Supabase (${res.status}): ${errText.slice(0, 120)}`);
          }
          await fetchCloudLeads(false);
          closeModal('backupModal');
          renderAll();
          showToast(`¡Listo! Se importaron ${validRows.length} leads a la nube.`);
        } else {
          leads = validRows.map(rowToLead);
          localStorage.removeItem(DEMO_FLAG_KEY);
          saveLocalCache();
          closeModal('backupModal');
          renderAll();
          showToast(`Se importaron ${leads.length} leads correctamente`);
        }
      } catch (err) {
        console.error('Import backup failed:', err);
        updateSyncBadge(useCloudApi ? 'cloud' : 'local');
        showToast(`Error al importar: ${err.message || 'formato inválido'}`);
      }
    };
    reader.readAsText(file);
  }

  // =========================================================
  // EVENT BINDINGS
  // =========================================================
  function bindEvents() {
    $('btnNewLead').addEventListener('click', () => openLeadForm());
    $('btnEmptyNewLead').addEventListener('click', () => openLeadForm());
    $('btnNotifications').addEventListener('click', () => {
      updateNotificationUI();
      openModal('notificationsModal');
    });
    $('btnEnableNotifications').addEventListener('click', requestNotificationPermission);
    $('btnTestNotification').addEventListener('click', async () => {
      if ('Notification' in window && Notification.permission === 'default') {
        await requestNotificationPermission();
        return;
      }
      await fireDeviceNotification(
        '⏰ En 10 minutos tienes un lead con Marcus Johnson',
        'Prueba de notificación • +1 (305) 555-0142 • Instagram'
      );
    });
    $('btnCheckinNow').addEventListener('click', () => startCheckinFlow(true));
    $('btnOpenCheckinFromBar').addEventListener('click', () => startCheckinFlow(true));
    $('btnExportImport').addEventListener('click', () => openModal('backupModal'));

    $('btnSyncCloud').addEventListener('click', async () => {
      const ok = await fetchCloudLeads(false);
      if (ok) {
        renderAll();
        showToast('Leads actualizados desde la nube');
      } else {
        showToast('Trabajando en modo local');
      }
    });

    $('btnClearDemo').addEventListener('click', () => {
      leads = leads.filter((l) => !l.isDemo);
      localStorage.removeItem(DEMO_FLAG_KEY);
      saveLocalCache();
      renderAll();
      showToast('Ejemplos eliminados. ¡Listo para tus leads reales!');
    });

    document.querySelectorAll('.kpi-card').forEach((card) => {
      card.addEventListener('click', () => {
        const qf = card.dataset.quickFilter;
        if (qf === 'decidido') {
          activeTab = 'all';
          filterStage = 'decidido';
          $('filterStage').value = 'decidido';
        } else {
          activeTab = qf;
          filterStage = '';
          $('filterStage').value = '';
        }
        document.querySelectorAll('.tab-btn').forEach((b) => {
          b.classList.toggle('active', b.dataset.tab === activeTab);
        });
        renderLeadsList();
      });
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        renderLeadsList();
      });
    });

    $('searchInput').addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderLeadsList();
    });
    $('filterStage').addEventListener('change', (e) => {
      filterStage = e.target.value;
      renderLeadsList();
    });
    $('filterSource').addEventListener('change', (e) => {
      filterSource = e.target.value;
      renderLeadsList();
    });

    $('leadForm').addEventListener('submit', handleLeadFormSubmit);
    $('leadNoSchedule').addEventListener('change', syncNoScheduleFields);
    $('leadStage').addEventListener('change', (e) => {
      $('btnQuickJanDate').classList.toggle('hidden', e.target.value !== 'enero');
    });
    $('btnQuickJanDate').addEventListener('click', () => {
      const now = new Date();
      const targetYear = now.getMonth() === 0 && now.getDate() <= 2 ? now.getFullYear() : now.getFullYear() + 1;
      $('leadDate').value = `${targetYear}-01-02`;
      $('leadTime').value = '10:00';
      showToast(`Fecha ajustada al 2 de Enero de ${targetYear} (10:00 AM)`);
    });
    $('btnPrefixUS').addEventListener('click', () => {
      const input = $('leadPhone');
      const val = input.value.trim();
      if (!val.startsWith('+1')) {
        input.value = '+1 ' + val.replace(/^\+?1?\s*/, '');
      }
      input.focus();
    });
    $('leadPhone').addEventListener('input', updateInlineDuplicateWarning);
    $('leadPhone').addEventListener('blur', () => {
      $('leadPhone').value = formatUSPhone($('leadPhone').value);
      updateInlineDuplicateWarning();
    });
    $('btnBannerOpenExisting').addEventListener('click', () => {
      if (!currentInlineDupId) return;
      const targetId = currentInlineDupId;
      closeModal('leadFormModal');
      openProfileModal(targetId);
    });

    // Duplicate Phone Modal Actions
    $('btnDupReplace').addEventListener('click', async () => {
      if (!pendingDuplicateSubmission) return;
      const { existingLead, payload } = pendingDuplicateSubmission;
      const keepOldNotes = $('dupKeepNotes').checked;

      let finalNotes = payload.notes;
      if (keepOldNotes && existingLead.notes) {
        finalNotes = payload.notes
          ? `${existingLead.notes}\n---\n${payload.notes}`
          : existingLead.notes;
      }

      const previousSnapshot = { ...existingLead };
      const isFuture = new Date(payload.scheduledAt).getTime() > Date.now();
      await updateLead(
        existingLead.id,
        {
          name: payload.name,
          scheduledAt: payload.scheduledAt,
          phone: payload.phone,
          email: payload.email || existingLead.email,
          source: payload.source,
          stage: payload.stage,
          notes: finalNotes,
          callStatus: payload.noSchedule
            ? 'por_agendar'
            : payload.stage === 'no_llamado'
              ? 'prioritario'
              : (isFuture ? 'pendiente' : existingLead.callStatus),
          priorityReminder: payload.noSchedule
            ? false
            : payload.stage === 'no_llamado'
              ? true
              : (isFuture ? false : existingLead.priorityReminder),
        }
      );

      pendingDuplicateSubmission = null;
      closeModal('duplicatePhoneModal');
      closeModal('leadFormModal');
      renderAll();

      showUndoToast(
        `Perfil de ${previousSnapshot.name} reemplazado por ${payload.name}`,
        async () => {
          await updateLead(
            previousSnapshot.id,
            {
              name: previousSnapshot.name,
              scheduledAt: previousSnapshot.scheduledAt,
              phone: previousSnapshot.phone,
              email: previousSnapshot.email,
              source: previousSnapshot.source,
              stage: previousSnapshot.stage,
              notes: previousSnapshot.notes,
              callStatus: previousSnapshot.callStatus,
              priorityReminder: previousSnapshot.priorityReminder,
            },
            `Se restauró el perfil original de ${previousSnapshot.name}`
          );
        }
      );
    });

    $('btnDupKeepBoth').addEventListener('click', async () => {
      if (!pendingDuplicateSubmission) return;
      const { payload } = pendingDuplicateSubmission;
      pendingDuplicateSubmission = null;
      closeModal('duplicatePhoneModal');
      await saveLeadPayload(payload);
    });

    $('btnDupViewExisting').addEventListener('click', () => {
      if (!pendingDuplicateSubmission) return;
      const existingId = pendingDuplicateSubmission.existingLead.id;
      pendingDuplicateSubmission = null;
      closeModal('duplicatePhoneModal');
      closeModal('leadFormModal');
      openProfileModal(existingId);
    });

    const handleCardClick = (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      const id = target.dataset.id;
      const lead = leads.find((l) => l.id === id);
      if (!lead) return;

      if (action === 'open-profile') {
        openProfileModal(id);
      } else if (action === 'quick-reschedule') {
        openProfileModal(id, true);
      } else if (action === 'copy-phone') {
        copyToClipboard(lead.phone, `Teléfono de ${lead.name} copiado`);
      } else if (action === 'mark-spoken') {
        updateLead(
          id,
          { callStatus: 'completada', priorityReminder: false },
          `${lead.name} marcado como hablado`
        );
      }
    };

    $('leadsGrid').addEventListener('click', handleCardClick);
    $('priorityGrid').addEventListener('click', handleCardClick);

    $('profileCopyPhone').addEventListener('click', () => {
      const lead = leads.find((l) => l.id === activeProfileId);
      if (lead) copyToClipboard(lead.phone, 'Teléfono copiado');
    });

    $('profileCalendarBtn').addEventListener('click', () => {
      const lead = leads.find((l) => l.id === activeProfileId);
      if (lead) downloadLeadCalendarAlarm(lead);
    });

    $('profileEditBtn').addEventListener('click', () => {
      const id = activeProfileId;
      closeModal('leadProfileModal');
      openLeadForm(id);
    });

    $('profileQuickStage').addEventListener('change', async (e) => {
      if (!activeProfileId) return;
      const newStage = e.target.value;
      const patch = { stage: newStage };
      if (newStage === 'no_llamado') {
        patch.priorityReminder = true;
        patch.callStatus = 'prioritario';
      }
      await updateLead(activeProfileId, patch, 'Etapa actualizada');
      openProfileModal(activeProfileId);
    });

    $('profileMarkSpoken').addEventListener('click', async () => {
      if (!activeProfileId) return;
      await updateLead(
        activeProfileId,
        { callStatus: 'completada', priorityReminder: false },
        'Llamada marcada como completada'
      );
      openProfileModal(activeProfileId);
    });

    $('profileMarkPriority').addEventListener('click', async () => {
      if (!activeProfileId) return;
      await updateLead(
        activeProfileId,
        { callStatus: 'prioritario', priorityReminder: true, stage: 'no_llamado' },
        'Movido a Recordatorios Prioritarios'
      );
      openProfileModal(activeProfileId);
    });

    $('profileMarkWaiting').addEventListener('click', async () => {
      if (!activeProfileId) return;
      await updateLead(
        activeProfileId,
        { callStatus: 'por_agendar', priorityReminder: false },
        'Movido a En espera por agendar hora'
      );
      openProfileModal(activeProfileId);
    });

    $('profileToggleReschedule').addEventListener('click', () => {
      $('profileRescheduleBox').classList.toggle('hidden');
    });

    $('profileSaveReschedule').addEventListener('click', async () => {
      if (!activeProfileId) return;
      const d = $('profileRescheduleDate').value;
      const t = $('profileRescheduleTime').value;
      if (!d || !t) {
        showToast('Selecciona fecha y hora.');
        return;
      }
      const newIso = combineDateTime(d, t);
      const lead = leads.find((l) => l.id === activeProfileId);
      await updateLead(
        activeProfileId,
        {
          scheduledAt: newIso,
          callStatus: 'pendiente',
          priorityReminder: false,
          stage: lead && lead.stage === 'no_llamado' ? 'decidido' : lead.stage,
        },
        `Reagendado para ${formatSchedule(newIso)}`
      );
      openProfileModal(activeProfileId);
    });

    $('profileSaveNotes').addEventListener('click', async () => {
      if (!activeProfileId) return;
      await updateLead(activeProfileId, { notes: $('profileNotesArea').value.trim() });
      $('notesSavedIndicator').classList.remove('hidden');
      setTimeout(() => $('notesSavedIndicator').classList.add('hidden'), 1800);
      showToast('Notas guardadas');
    });

    $('profileDeleteBtn').addEventListener('click', async () => {
      if (!activeProfileId) return;
      const lead = leads.find((l) => l.id === activeProfileId);
      if (!lead) return;
      if (confirm(`¿Seguro que quieres eliminar el perfil de ${lead.name}?`)) {
        const deletedId = activeProfileId;
        const ok = await deleteLeadRecord(deletedId);
        if (ok) {
          activeProfileId = null;
          closeModal('leadProfileModal');
          showToast('Contacto eliminado');
        }
      }
    });

    $('btnCheckinPriority').addEventListener('click', () => handleCheckinDecision('priority'));
    $('btnCheckinSpoken').addEventListener('click', () => handleCheckinDecision('spoken'));
    $('btnCheckinShowReschedule').addEventListener('click', () => {
      $('checkinReschedulePanel').classList.toggle('hidden');
    });
    $('btnCheckinConfirmReschedule').addEventListener('click', () => handleCheckinDecision('reschedule'));
    $('btnDismissCheckin').addEventListener('click', () => {
      closeModal('checkinModal');
      showToast('Puedes responder los pendientes luego desde la barra superior.');
    });
    $('checkinCopyBtn').addEventListener('click', () => {
      const lead = leads.find((l) => l.id === checkinQueue[checkinIndex]);
      if (lead) copyToClipboard(lead.phone, 'Teléfono copiado');
    });

    $('btnExportJson').addEventListener('click', exportBackup);
    $('inputImportJson').addEventListener('change', (e) => {
      importBackup(e.target.files[0]);
      e.target.value = '';
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop && backdrop.id !== 'checkinModal') {
          closeModal(backdrop.id);
        }
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ['leadFormModal', 'leadProfileModal', 'backupModal', 'notificationsModal', 'duplicatePhoneModal'].forEach((id) => {
          if (!$(id).classList.contains('hidden')) closeModal(id);
        });
      }
    });
  }

  // =========================================================
  // INIT
  // =========================================================
  async function init() {
    bindEvents();
    renderHeaderDate();
    await registerServiceWorker();
    updateNotificationUI();
    await loadLeads();
    renderAll();

    // Check 10-min upcoming notifications immediately and every 15 seconds
    checkUpcomingLeadNotifications();
    setInterval(checkUpcomingLeadNotifications, 15 * 1000);

    // Every time the user enters the page, automatically ask about overdue pending leads
    setTimeout(() => {
      startCheckinFlow(false);
    }, 350);

    // Refresh only when user returns to the tab (at most once every 30s) — zero idle polling!
    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState === 'visible' && useCloudApi && !isAnyModalOpen()) {
        if (Date.now() - lastCloudFetchAt >= 30 * 1000) {
          const ok = await fetchCloudLeads(true);
          if (ok) {
            renderAll();
            checkUpcomingLeadNotifications();
          }
        }
      }
    });

    // Update overdue visual indicators locally every 60s (zero network calls)
    setInterval(() => {
      renderOverdueIndicators();
    }, 60 * 1000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
