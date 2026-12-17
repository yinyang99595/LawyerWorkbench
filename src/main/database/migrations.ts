import type { Database } from 'sql.js';

export interface Migration {
  version: number;
  name: string;
  up(database: Database): void;
}

export const migrations: Migration[] = [
  {
    version: 1,
    name: 'bootstrap_application_metadata',
    up(database) {
      database.run(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS app_metadata (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    }
  },
  {
    version: 2,
    name: 'create_settings_and_tags',
    up(database) {
      database.run(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS tags (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL CHECK(length(trim(name)) > 0),
          color TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_tags_active_name
          ON tags(name COLLATE NOCASE)
          WHERE deleted_at IS NULL;
      `);
    }
  },
  {
    version: 3,
    name: 'create_cases',
    up(database) {
      database.run(`
        CREATE TABLE IF NOT EXISTS cases (
          id TEXT PRIMARY KEY,
          case_name TEXT NOT NULL CHECK(length(trim(case_name)) BETWEEN 1 AND 200),
          case_number TEXT,
          case_type TEXT NOT NULL CHECK(length(trim(case_type)) BETWEEN 1 AND 40),
          status TEXT NOT NULL,
          court TEXT,
          judge TEXT,
          filing_date TEXT,
          hearing_date TEXT,
          amount TEXT,
          description TEXT,
          notes TEXT,
          archived_at TEXT,
          archived_from_status TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_cases_active_updated
          ON cases(updated_at DESC)
          WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_cases_active_status
          ON cases(status)
          WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_cases_active_type
          ON cases(case_type)
          WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_cases_active_hearing
          ON cases(hearing_date)
          WHERE deleted_at IS NULL AND hearing_date IS NOT NULL;
      `);
    }
  },
  {
    version: 4,
    name: 'create_clients_and_case_clients',
    up(database) {
      database.run(`
        CREATE TABLE IF NOT EXISTS clients (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
          client_type TEXT NOT NULL CHECK(length(trim(client_type)) BETWEEN 1 AND 40),
          phone TEXT,
          email TEXT,
          address TEXT,
          notes TEXT,
          archived_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );
        CREATE TABLE IF NOT EXISTS case_clients (
          case_id TEXT NOT NULL REFERENCES cases(id),
          client_id TEXT NOT NULL REFERENCES clients(id),
          is_primary INTEGER NOT NULL DEFAULT 0 CHECK(is_primary IN (0, 1)),
          created_at TEXT NOT NULL,
          PRIMARY KEY(case_id, client_id)
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_case_clients_primary
          ON case_clients(case_id) WHERE is_primary = 1;
        CREATE INDEX IF NOT EXISTS idx_case_clients_client ON case_clients(client_id);
        CREATE INDEX IF NOT EXISTS idx_clients_active_updated ON clients(updated_at DESC) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_clients_active_type ON clients(client_type) WHERE deleted_at IS NULL;
      `);
    }
  },
  {
    version: 5,
    name: 'create_documents',
    up(database) {
      database.run(`
        CREATE TABLE IF NOT EXISTS documents (
          id TEXT PRIMARY KEY,
          case_id TEXT NOT NULL REFERENCES cases(id),
          title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
          document_type TEXT NOT NULL CHECK(length(trim(document_type)) BETWEEN 1 AND 40),
          document_date TEXT,
          status TEXT NOT NULL,
          description TEXT,
          notes TEXT,
          storage_key TEXT NOT NULL UNIQUE,
          original_file_name TEXT NOT NULL,
          mime_type TEXT,
          file_size INTEGER NOT NULL CHECK(file_size >= 0),
          sha256 TEXT NOT NULL,
          archived_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_documents_case_active_updated ON documents(case_id, updated_at DESC) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_documents_active_type ON documents(document_type) WHERE deleted_at IS NULL;
        CREATE INDEX IF NOT EXISTS idx_documents_active_status ON documents(status) WHERE deleted_at IS NULL;
      `);
    }
  },
  { version: 6, name: 'create_evidence_issues_matrix', up(database) { database.run(`
    CREATE TABLE IF NOT EXISTS evidence (id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), title TEXT NOT NULL, evidence_type TEXT NOT NULL, source TEXT, description TEXT, obtained_date TEXT, status TEXT NOT NULL, authenticity_status TEXT NOT NULL, relevance_status TEXT NOT NULL, admissibility_status TEXT NOT NULL, notes TEXT, archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
    CREATE TABLE IF NOT EXISTS issues (id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), title TEXT NOT NULL, description TEXT, status TEXT NOT NULL, priority TEXT NOT NULL, notes TEXT, archived_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
    CREATE TABLE IF NOT EXISTS issue_evidence (issue_id TEXT NOT NULL REFERENCES issues(id), evidence_id TEXT NOT NULL REFERENCES evidence(id), relation_type TEXT NOT NULL, strength TEXT NOT NULL, proof_description TEXT, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(issue_id, evidence_id));
    CREATE INDEX IF NOT EXISTS idx_evidence_case_active ON evidence(case_id, updated_at DESC) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_issues_case_active ON issues(case_id, updated_at DESC) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_issue_evidence_evidence ON issue_evidence(evidence_id);
  `); } },
  { version: 7, name: 'create_evidence_files', up(database) { database.run(`
    CREATE TABLE IF NOT EXISTS evidence_files (id TEXT PRIMARY KEY, evidence_id TEXT NOT NULL REFERENCES evidence(id), storage_key TEXT NOT NULL UNIQUE, original_file_name TEXT NOT NULL, mime_type TEXT, file_size INTEGER NOT NULL, sha256 TEXT NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_evidence_files_active ON evidence_files(evidence_id) WHERE deleted_at IS NULL;
  `); } },
  { version: 8, name: 'create_tasks_and_calendar_events', up(database) { database.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      case_id TEXT REFERENCES cases(id),
      title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
      status TEXT NOT NULL,
      priority TEXT NOT NULL,
      due_date TEXT,
      description TEXT,
      notes TEXT,
      archived_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_active_due ON tasks(due_date, updated_at DESC) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_tasks_active_status ON tasks(status) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_tasks_case_active ON tasks(case_id, updated_at DESC) WHERE deleted_at IS NULL;
    CREATE TABLE IF NOT EXISTS calendar_events (
      id TEXT PRIMARY KEY,
      case_id TEXT REFERENCES cases(id),
      title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
      event_type TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_calendar_events_active_start ON calendar_events(start_at) WHERE deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS idx_calendar_events_case_active ON calendar_events(case_id, start_at) WHERE deleted_at IS NULL;
  `); } }
];
