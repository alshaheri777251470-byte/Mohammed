// Mortakiz SQLite Schema v1 — 38 tables and 21 indexes
// Designed to be identical across native iOS Capacitor SQLite and offline SQLite 3 WASM (sql.js + OPFS).
// Every entity table retains relational indexed columns plus a lossless payload column (AES-256-GCM encrypted when a key is active).

export const SQLITE_DB_NAME = 'mortakiz_primary_v1';
export const SQLITE_SCHEMA_VERSION = 1;
export const EXPECTED_TABLES_COUNT = 38;
export const EXPECTED_INDEXES_COUNT = 21;

export const SQLITE_V1_TABLE_NAMES = [
  'meta',
  'central_info',
  'org_structure',
  'committees',
  'decisions',
  'units',
  'villages',
  'census_records',
  'residents',
  'figures',
  'schools',
  'teachers',
  'education_programs',
  'mosques',
  'facilities',
  'tasks',
  'projects',
  'studies',
  'daily_activities',
  'councils',
  'field_visits',
  'meetings',
  'courses',
  'reports_and_issues',
  'social_affairs',
  'safety_incidents',
  'catalog_items',
  'archive',
  'operations_log',
  'unit_configs',
  'custom_sections',
  'custom_section_records',
  'custom_fields',
  'trash_bin',
  'structured_reports',
  'report_memory',
  'vault_kv',
  'db_migrations',
] as const;

export const SQLITE_V1_INDEX_NAMES = [
  'idx_villages_name',
  'idx_villages_code',
  'idx_census_village_id',
  'idx_residents_village_id',
  'idx_figures_village_id',
  'idx_schools_village_id',
  'idx_teachers_school_id',
  'idx_edu_programs_village_id',
  'idx_mosques_village_id',
  'idx_facilities_village_id',
  'idx_tasks_status_due',
  'idx_projects_village_status',
  'idx_studies_village_id',
  'idx_daily_date_village',
  'idx_councils_date',
  'idx_visits_date_village',
  'idx_meetings_date',
  'idx_issues_status_village',
  'idx_archive_category_date',
  'idx_custom_sec_records_sec',
  'idx_structured_reports_date',
] as const;

export const SQLITE_V1_TABLE_DDLS: string[] = [
  `CREATE TABLE IF NOT EXISTS meta (
    id TEXT PRIMARY KEY,
    schema_version INTEGER NOT NULL DEFAULT 1,
    system_name TEXT,
    uzlah TEXT,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS central_info (
    id TEXT PRIMARY KEY,
    manager_name TEXT,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS org_structure (
    id TEXT PRIMARY KEY,
    role TEXT,
    status TEXT,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS committees (
    id TEXT PRIMARY KEY,
    name TEXT,
    status TEXT,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY,
    date TEXT,
    title TEXT,
    status TEXT,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS units (
    id TEXT PRIMARY KEY,
    name TEXT,
    parent_id TEXT,
    village_id TEXT,
    status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS villages (
    id TEXT PRIMARY KEY,
    code TEXT,
    name TEXT,
    uzlah TEXT,
    pop INTEGER DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS census_records (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    census_date TEXT,
    period_label TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS residents (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    name TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS figures (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    category TEXT,
    name TEXT,
    scope TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS schools (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    name TEXT,
    sector_type TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS teachers (
    id TEXT PRIMARY KEY,
    school_id TEXT,
    village_id TEXT,
    name TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS education_programs (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    school_id TEXT,
    sub_type TEXT,
    date TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS mosques (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    name TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS facilities (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    category TEXT,
    name TEXT,
    status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    unit_id TEXT,
    village_id TEXT,
    project_id TEXT,
    due_date TEXT,
    priority TEXT,
    status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    type TEXT,
    status TEXT,
    start_date TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS studies (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    sector TEXT,
    status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS daily_activities (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    date TEXT,
    type TEXT,
    status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS councils (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    date TEXT,
    session_type TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS field_visits (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    date TEXT,
    follow_up_status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS meetings (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    date TEXT,
    title TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS courses (
    id TEXT PRIMARY KEY,
    date TEXT,
    title TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS reports_and_issues (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    date TEXT,
    priority TEXT,
    status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS social_affairs (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    date TEXT,
    category TEXT,
    status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS safety_incidents (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    date TEXT,
    severity TEXT,
    status TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS catalog_items (
    id TEXT PRIMARY KEY,
    code TEXT,
    category TEXT,
    title TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS archive (
    id TEXT PRIMARY KEY,
    village_id TEXT,
    unit_id TEXT,
    category TEXT,
    date TEXT,
    blob_id TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS operations_log (
    id TEXT PRIMARY KEY,
    timestamp TEXT,
    action TEXT,
    module_key TEXT,
    result TEXT,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS unit_configs (
    key TEXT PRIMARY KEY,
    sort_order INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 1,
    payload TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS custom_sections (
    id TEXT PRIMARY KEY,
    name TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 1,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS custom_section_records (
    id TEXT PRIMARY KEY,
    section_id TEXT NOT NULL,
    village_id TEXT,
    date TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS custom_fields (
    id TEXT PRIMARY KEY,
    target_section TEXT NOT NULL,
    field_type TEXT,
    visible INTEGER NOT NULL DEFAULT 1,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS trash_bin (
    id TEXT PRIMARY KEY,
    source_type TEXT,
    collection TEXT,
    deleted_at TEXT,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS structured_reports (
    id TEXT PRIMARY KEY,
    report_date TEXT,
    village_id TEXT,
    uzlah TEXT,
    report_type TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS report_memory (
    id TEXT PRIMARY KEY,
    encrypted INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS vault_kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    encrypted INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS db_migrations (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    status TEXT NOT NULL,
    records_count INTEGER NOT NULL DEFAULT 0,
    source TEXT,
    integrity_result TEXT,
    details TEXT,
    applied_at TEXT NOT NULL
  )`,
];

export const SQLITE_V1_INDEX_DDLS: string[] = [
  'CREATE INDEX IF NOT EXISTS idx_villages_name ON villages (name)',
  'CREATE INDEX IF NOT EXISTS idx_villages_code ON villages (code)',
  'CREATE INDEX IF NOT EXISTS idx_census_village_id ON census_records (village_id)',
  'CREATE INDEX IF NOT EXISTS idx_residents_village_id ON residents (village_id)',
  'CREATE INDEX IF NOT EXISTS idx_figures_village_id ON figures (village_id)',
  'CREATE INDEX IF NOT EXISTS idx_schools_village_id ON schools (village_id)',
  'CREATE INDEX IF NOT EXISTS idx_teachers_school_id ON teachers (school_id)',
  'CREATE INDEX IF NOT EXISTS idx_edu_programs_village_id ON education_programs (village_id)',
  'CREATE INDEX IF NOT EXISTS idx_mosques_village_id ON mosques (village_id)',
  'CREATE INDEX IF NOT EXISTS idx_facilities_village_id ON facilities (village_id)',
  'CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON tasks (status, due_date)',
  'CREATE INDEX IF NOT EXISTS idx_projects_village_status ON projects (village_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_studies_village_id ON studies (village_id)',
  'CREATE INDEX IF NOT EXISTS idx_daily_date_village ON daily_activities (date, village_id)',
  'CREATE INDEX IF NOT EXISTS idx_councils_date ON councils (date)',
  'CREATE INDEX IF NOT EXISTS idx_visits_date_village ON field_visits (date, village_id)',
  'CREATE INDEX IF NOT EXISTS idx_meetings_date ON meetings (date)',
  'CREATE INDEX IF NOT EXISTS idx_issues_status_village ON reports_and_issues (status, village_id)',
  'CREATE INDEX IF NOT EXISTS idx_archive_category_date ON archive (category, date)',
  'CREATE INDEX IF NOT EXISTS idx_custom_sec_records_sec ON custom_section_records (section_id)',
  'CREATE INDEX IF NOT EXISTS idx_structured_reports_date ON structured_reports (report_date, village_id)',
];
