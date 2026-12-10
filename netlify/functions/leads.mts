import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";

const db = getDatabase();

interface LeadRow {
  id: string;
  name: string;
  scheduled_at: string;
  email: string;
  phone: string;
  source: string;
  stage: string;
  call_status: string;
  priority_reminder: boolean;
  notes: string;
  created_at: string;
  updated_at: string;
}

function rowToLead(row: LeadRow) {
  return {
    id: row.id,
    name: row.name,
    scheduledAt: new Date(row.scheduled_at).toISOString(),
    email: row.email || "",
    phone: row.phone,
    source: row.source || "ads",
    stage: row.stage || "entusiasmado",
    callStatus: row.call_status || "pendiente",
    priorityReminder: Boolean(row.priority_reminder),
    notes: row.notes || "",
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export default async (req: Request, context: Context) => {
  const id = context.params?.id;

  try {
    // GET /api/leads -> list all leads
    if (req.method === "GET" && !id) {
      const rows = await db.sql<LeadRow>`
        SELECT * FROM leads
        ORDER BY priority_reminder DESC, scheduled_at ASC
      `;
      return jsonResponse({ leads: rows.map(rowToLead) });
    }

    // POST /api/leads -> create single lead or bulk import
    if (req.method === "POST" && !id) {
      const body = await req.json();

      // Bulk import from JSON backup
      if (Array.isArray(body?.importLeads)) {
        const imported = [];
        for (const item of body.importLeads) {
          if (!item?.name || !item?.phone || !item?.scheduledAt) continue;
          const leadId = item.id || crypto.randomUUID();
          const [row] = await db.sql<LeadRow>`
            INSERT INTO leads (
              id, name, scheduled_at, email, phone, source, stage,
              call_status, priority_reminder, notes, created_at, updated_at
            ) VALUES (
              ${leadId},
              ${String(item.name).trim()},
              ${new Date(item.scheduledAt).toISOString()},
              ${String(item.email || "").trim()},
              ${String(item.phone).trim()},
              ${String(item.source || "ads")},
              ${String(item.stage || "entusiasmado")},
              ${String(item.callStatus || "pendiente")},
              ${Boolean(item.priorityReminder)},
              ${String(item.notes || "").trim()},
              ${item.createdAt ? new Date(item.createdAt).toISOString() : new Date().toISOString()},
              NOW()
            )
            ON CONFLICT (id) DO UPDATE SET
              name = EXCLUDED.name,
              scheduled_at = EXCLUDED.scheduled_at,
              email = EXCLUDED.email,
              phone = EXCLUDED.phone,
              source = EXCLUDED.source,
              stage = EXCLUDED.stage,
              call_status = EXCLUDED.call_status,
              priority_reminder = EXCLUDED.priority_reminder,
              notes = EXCLUDED.notes,
              updated_at = NOW()
            RETURNING *
          `;
          if (row) imported.push(rowToLead(row));
        }
        return jsonResponse({ importedCount: imported.length, leads: imported }, 201);
      }

      // Single lead creation
      const { name, scheduledAt, email, phone, source, stage, callStatus, priorityReminder, notes } = body || {};
      if (!name || !phone || !scheduledAt) {
        return jsonResponse({ error: "Faltan campos obligatorios (name, phone, scheduledAt)." }, 400);
      }

      const newId = body.id || crypto.randomUUID();
      const [row] = await db.sql<LeadRow>`
        INSERT INTO leads (
          id, name, scheduled_at, email, phone, source, stage,
          call_status, priority_reminder, notes, created_at, updated_at
        ) VALUES (
          ${newId},
          ${String(name).trim()},
          ${new Date(scheduledAt).toISOString()},
          ${String(email || "").trim()},
          ${String(phone).trim()},
          ${String(source || "ads")},
          ${String(stage || "entusiasmado")},
          ${String(callStatus || "pendiente")},
          ${Boolean(priorityReminder)},
          ${String(notes || "").trim()},
          NOW(),
          NOW()
        )
        RETURNING *
      `;
      return jsonResponse({ lead: rowToLead(row) }, 201);
    }

    // PATCH /api/leads/:id -> update existing lead
    if (req.method === "PATCH" && id) {
      const existingRows = await db.sql<LeadRow>`SELECT * FROM leads WHERE id = ${id}`;
      if (existingRows.length === 0) {
        return jsonResponse({ error: "Lead no encontrado." }, 404);
      }
      const prev = existingRows[0];
      const body = await req.json();

      const nextName = body.name !== undefined ? String(body.name).trim() : prev.name;
      const nextScheduledAt =
        body.scheduledAt !== undefined ? new Date(body.scheduledAt).toISOString() : prev.scheduled_at;
      const nextEmail = body.email !== undefined ? String(body.email).trim() : prev.email;
      const nextPhone = body.phone !== undefined ? String(body.phone).trim() : prev.phone;
      const nextSource = body.source !== undefined ? String(body.source) : prev.source;
      const nextStage = body.stage !== undefined ? String(body.stage) : prev.stage;
      const nextCallStatus = body.callStatus !== undefined ? String(body.callStatus) : prev.call_status;
      const nextPriority =
        body.priorityReminder !== undefined ? Boolean(body.priorityReminder) : prev.priority_reminder;
      const nextNotes = body.notes !== undefined ? String(body.notes).trim() : prev.notes;

      const [updated] = await db.sql<LeadRow>`
        UPDATE leads SET
          name = ${nextName},
          scheduled_at = ${nextScheduledAt},
          email = ${nextEmail},
          phone = ${nextPhone},
          source = ${nextSource},
          stage = ${nextStage},
          call_status = ${nextCallStatus},
          priority_reminder = ${nextPriority},
          notes = ${nextNotes},
          updated_at = NOW()
        WHERE id = ${id}
        RETURNING *
      `;
      return jsonResponse({ lead: rowToLead(updated) });
    }

    // DELETE /api/leads/:id -> delete lead
    if (req.method === "DELETE" && id) {
      await db.sql`DELETE FROM leads WHERE id = ${id}`;
      return jsonResponse({ ok: true, id });
    }

    return jsonResponse({ error: "Método no permitido." }, 405);
  } catch (err) {
    console.error("API /api/leads error:", err);
    return jsonResponse({ error: "Error interno en la base de datos." }, 500);
  }
};

export const config: Config = {
  path: ["/api/leads", "/api/leads/:id"],
};
