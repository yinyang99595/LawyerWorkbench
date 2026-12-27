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
  `); } },
  { version: 9, name: 'add_task_source_columns', up(database) { database.run(`
    ALTER TABLE tasks ADD COLUMN source_type TEXT;
    ALTER TABLE tasks ADD COLUMN source_id TEXT;
    CREATE INDEX IF NOT EXISTS idx_tasks_source ON tasks(source_type, source_id) WHERE deleted_at IS NULL;
  `); } },
  { version: 10, name: 'persist_task_drafts_and_idempotency', up(database) { database.run(`
    CREATE TABLE IF NOT EXISTS task_drafts (
      key TEXT PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL CHECK(length(trim(title)) > 0),
      case_id TEXT,
      due_date TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_drafts_updated ON task_drafts(updated_at DESC);
    ALTER TABLE tasks ADD COLUMN draft_id TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_draft_id ON tasks(draft_id) WHERE draft_id IS NOT NULL;
  `); } },
  {
    version: 11,
    name: 'create_search_index_and_assistant_tables',
    up(database) {
      database.run(`
        CREATE TABLE IF NOT EXISTS search_chunks (
          id TEXT PRIMARY KEY,
          source_type TEXT NOT NULL CHECK(source_type IN ('case','client','document','evidence','issue','task','calendar_event')),
          source_id TEXT NOT NULL,
          case_id TEXT REFERENCES cases(id) ON DELETE CASCADE,
          source_title TEXT NOT NULL,
          chunk_index INTEGER NOT NULL CHECK(chunk_index >= 0),
          locator TEXT NOT NULL,
          text TEXT NOT NULL CHECK(length(trim(text)) > 0),
          char_start INTEGER NOT NULL CHECK(char_start >= 0),
          char_end INTEGER NOT NULL CHECK(char_end >= char_start),
          indexed_at TEXT NOT NULL,
          UNIQUE(source_type, source_id, chunk_index)
        );
        CREATE INDEX IF NOT EXISTS idx_search_chunks_case ON search_chunks(case_id, source_type);
        CREATE INDEX IF NOT EXISTS idx_search_chunks_source ON search_chunks(source_type, source_id);
        CREATE TABLE IF NOT EXISTS search_index_state (
          source_type TEXT NOT NULL,
          source_id TEXT NOT NULL,
          case_id TEXT REFERENCES cases(id) ON DELETE CASCADE,
          source_title TEXT NOT NULL,
          source_updated_at TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          chunk_count INTEGER NOT NULL CHECK(chunk_count >= 0),
          indexed_at TEXT NOT NULL,
          PRIMARY KEY(source_type, source_id)
        );
        CREATE INDEX IF NOT EXISTS idx_search_index_state_case ON search_index_state(case_id);
        CREATE TABLE IF NOT EXISTS search_index_dirty (
          source_type TEXT NOT NULL,
          source_id TEXT NOT NULL,
          case_id TEXT,
          changed_at TEXT NOT NULL,
          PRIMARY KEY(source_type, source_id)
        );
        CREATE INDEX IF NOT EXISTS idx_search_index_dirty_changed ON search_index_dirty(changed_at);
        CREATE TABLE IF NOT EXISTS assistant_threads (
          id TEXT PRIMARY KEY,
          scope_case_id TEXT REFERENCES cases(id) ON DELETE SET NULL,
          title TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          deleted_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_assistant_threads_case ON assistant_threads(scope_case_id, updated_at DESC) WHERE deleted_at IS NULL;
        CREATE TABLE IF NOT EXISTS assistant_messages (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL REFERENCES assistant_threads(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
          content TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL CHECK(status IN ('pending','streaming','complete','stopped','error')),
          citations_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_assistant_messages_thread ON assistant_messages(thread_id, created_at, id);
        CREATE TABLE IF NOT EXISTS assistant_tool_audit (
          id TEXT PRIMARY KEY,
          thread_id TEXT REFERENCES assistant_threads(id) ON DELETE SET NULL,
          message_id TEXT REFERENCES assistant_messages(id) ON DELETE SET NULL,
          tool_name TEXT NOT NULL,
          tool_kind TEXT NOT NULL CHECK(tool_kind IN ('read','write')),
          case_id TEXT REFERENCES cases(id) ON DELETE SET NULL,
          status TEXT NOT NULL CHECK(status IN ('requested','completed','failed','denied')),
          summary TEXT,
          duration_ms INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_assistant_tool_audit_thread ON assistant_tool_audit(thread_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_assistant_tool_audit_tool ON assistant_tool_audit(tool_name, created_at DESC);

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_cases_ai AFTER INSERT ON cases BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('case', NEW.id, NEW.id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_cases_au AFTER UPDATE ON cases BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('case', NEW.id, NEW.id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_cases_ad AFTER DELETE ON cases BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('case', OLD.id, OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_clients_ai AFTER INSERT ON clients BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('client', NEW.id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_clients_au AFTER UPDATE ON clients BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('client', NEW.id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_clients_ad AFTER DELETE ON clients BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('client', OLD.id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_case_clients_ai AFTER INSERT ON case_clients BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('case', NEW.case_id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('client', NEW.client_id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_case_clients_au AFTER UPDATE ON case_clients BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('case', NEW.case_id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('client', NEW.client_id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_case_clients_ad AFTER DELETE ON case_clients BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('case', OLD.case_id, OLD.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('client', OLD.client_id, NULL, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_documents_ai AFTER INSERT ON documents BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('document', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_documents_au AFTER UPDATE ON documents BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('document', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_documents_ad AFTER DELETE ON documents BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('document', OLD.id, OLD.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_evidence_ai AFTER INSERT ON evidence BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('evidence', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_evidence_au AFTER UPDATE ON evidence BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('evidence', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_evidence_ad AFTER DELETE ON evidence BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('evidence', OLD.id, OLD.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_evidence_files_ai AFTER INSERT ON evidence_files BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('evidence', NEW.evidence_id, (SELECT case_id FROM evidence WHERE id = NEW.evidence_id), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_evidence_files_au AFTER UPDATE ON evidence_files BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('evidence', NEW.evidence_id, (SELECT case_id FROM evidence WHERE id = NEW.evidence_id), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_evidence_files_ad AFTER DELETE ON evidence_files BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('evidence', OLD.evidence_id, (SELECT case_id FROM evidence WHERE id = OLD.evidence_id), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_issues_ai AFTER INSERT ON issues BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('issue', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_issues_au AFTER UPDATE ON issues BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('issue', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_issues_ad AFTER DELETE ON issues BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('issue', OLD.id, OLD.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_issue_evidence_ai AFTER INSERT ON issue_evidence BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('issue', NEW.issue_id, (SELECT case_id FROM issues WHERE id = NEW.issue_id), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_issue_evidence_au AFTER UPDATE ON issue_evidence BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('issue', NEW.issue_id, (SELECT case_id FROM issues WHERE id = NEW.issue_id), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) SELECT 'issue', OLD.issue_id, (SELECT case_id FROM issues WHERE id = OLD.issue_id), strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE OLD.issue_id <> NEW.issue_id;
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_issue_evidence_ad AFTER DELETE ON issue_evidence BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('issue', OLD.issue_id, (SELECT case_id FROM issues WHERE id = OLD.issue_id), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_tasks_ai AFTER INSERT ON tasks BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('task', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_tasks_au AFTER UPDATE ON tasks BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('task', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_tasks_ad AFTER DELETE ON tasks BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('task', OLD.id, OLD.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;

        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_calendar_events_ai AFTER INSERT ON calendar_events BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('calendar_event', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_calendar_events_au AFTER UPDATE ON calendar_events BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('calendar_event', NEW.id, NEW.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
        CREATE TRIGGER IF NOT EXISTS trg_search_dirty_calendar_events_ad AFTER DELETE ON calendar_events BEGIN
          INSERT OR REPLACE INTO search_index_dirty(source_type, source_id, case_id, changed_at) VALUES ('calendar_event', OLD.id, OLD.case_id, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
        END;
      `);
    }
  }
];
