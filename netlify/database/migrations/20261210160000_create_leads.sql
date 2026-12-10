CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'ads',
  stage TEXT NOT NULL DEFAULT 'entusiasmado',
  call_status TEXT NOT NULL DEFAULT 'pendiente',
  priority_reminder BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_leads_scheduled_at ON leads (scheduled_at);
CREATE INDEX IF NOT EXISTS idx_leads_priority ON leads (priority_reminder);
