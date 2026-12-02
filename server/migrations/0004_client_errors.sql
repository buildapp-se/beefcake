-- Felrapporter från klienten (window.onerror, unhandledrejection): meddelande, rutt och byggversion,
-- aldrig något ur passen. Workern behåller de 50 senaste per konto (server/src/index.ts).
CREATE TABLE IF NOT EXISTS client_errors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  created_at TEXT NOT NULL,
  message TEXT NOT NULL,
  route TEXT NOT NULL,
  build TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_client_errors_owner_id
  ON client_errors(owner, id DESC);
