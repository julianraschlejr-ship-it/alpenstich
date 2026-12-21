-- Projekt Alpenstich – Race Control: Kernschema
-- Läuft auf PostgreSQL >= 14 und auf PGlite (eingebettet, Demo/Entwicklung).
-- Geometrien: Koordinaten als lat/lon (WGS84) + GeoJSON; PostGIS-Spalten folgen in 0002 (falls verfügbar).

create table projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  is_demo boolean not null default false,
  planned_start_at timestamptz,
  target_duration_s integer not null default 72000,
  settings jsonb not null default '{}'::jsonb,
  active_route_version_id uuid,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  display_name text not null,
  password_hash text,               -- scrypt; null für Gast-Zugänge
  is_guest boolean not null default false,
  created_at timestamptz not null default now()
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,   -- sha256 des Cookie-Tokens, Token selbst wird nie gespeichert
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index sessions_user_idx on sessions(user_id);

create table memberships (
  project_id uuid not null references projects(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('admin','navigator','crew_driver','rider','guest')),
  phone text,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index memberships_user_idx on memberships(user_id);

create table guest_links (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  label text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table devices (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  role text not null check (role in ('rider','vehicle')),
  label text not null,
  person_name text,
  user_id uuid references users(id) on delete set null,   -- darf per Browser melden
  source text not null check (source in ('owntracks','traccar','browser','simulation')),
  ingest_username text,               -- OwnTracks Basic-Auth-Benutzer
  token_hash text,                    -- sha256(token); Token nur einmalig im Klartext angezeigt
  token_hint text,                    -- letzte 4 Zeichen zur Wiedererkennung
  tracking_enabled boolean not null default true,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (project_id, role, label)
);
create index devices_project_idx on devices(project_id);
create unique index devices_ingest_user_idx on devices(ingest_username) where ingest_username is not null;

create table route_versions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  version integer not null,
  is_demo boolean not null default false,
  label text,
  original_filename text not null,
  original_sha256 text not null,
  original_bytes integer not null,
  original_gpx text not null,         -- Originaldatei unverändert
  stats jsonb not null,
  points jsonb not null,              -- [[lat,lon,ele,seg,cumM], …] volle Auflösung
  display_geojson jsonb not null,     -- vereinfacht (Darstellung)
  profile jsonb not null,             -- Höhenprofil [[km, ele], …]
  waypoints jsonb not null default '[]'::jsonb,
  warnings jsonb not null default '[]'::jsonb,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (project_id, version),
  unique (project_id, original_sha256)  -- identische Datei wird nicht erneut gespeichert
);
alter table projects add constraint projects_active_route_fk foreign key (active_route_version_id) references route_versions(id) on delete set null;

create table route_pois (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null check (kind in ('hazard','pass','border','water','info')),
  name text not null,
  note text,
  lat double precision not null,
  lon double precision not null,
  route_m double precision,
  severity text not null default 'info' check (severity in ('info','warn','critical')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);
create index route_pois_project_idx on route_pois(project_id);

create table stops (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  code text not null,
  name text not null,
  sort_order integer not null,
  kind text not null default 'planned' check (kind in ('planned','optional','fallback')),
  status text not null default 'draft' check (status in ('draft','review','confirmed','skipped','done')),
  active boolean not null default true,
  planned_km double precision not null,
  route_m double precision,                -- km entlang aktiver Route (aus Treffpunkt-Projektion)
  route_version_id uuid references route_versions(id) on delete set null,
  route_offset_m double precision,         -- Abstand Treffpunkt → GPX
  rider_lat double precision,
  rider_lon double precision,
  rider_precision text not null default 'none' check (rider_precision in ('none','approx','verified','demo')),
  parking_lat double precision,
  parking_lon double precision,
  parking_precision text not null default 'none' check (parking_precision in ('none','approx','verified','demo')),
  footpath_note text,
  max_stop_min integer not null default 4,
  materials jsonb not null default '[]'::jsonb,   -- [{label, done}]
  tasks jsonb not null default '[]'::jsonb,
  access_notes text,
  parking_rights text,
  pass_notes text,
  closures text,
  fallback_stop_id uuid references stops(id) on delete set null,
  planned_rider_eta timestamptz,
  planned_crew_eta timestamptz,
  rider_eta_override timestamptz,
  rider_eta_override_by uuid references users(id) on delete set null,
  crew_arrived_at timestamptz,
  rider_arrived_at timestamptz,
  rider_departed_at timestamptz,
  is_demo_pin boolean not null default false,
  version integer not null default 1,      -- optimistische Sperre gegen stilles Überschreiben
  updated_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  constraint confirmed_requires_pins check (status not in ('confirmed','done') or (rider_lat is not null and parking_lat is not null)),
  unique (project_id, code)
);
create index stops_project_idx on stops(project_id, sort_order);

create table stop_status_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  stop_id uuid not null references stops(id) on delete cascade,
  from_status text,
  to_status text not null,
  actor_user_id uuid references users(id) on delete set null,
  actor_label text,
  note text,
  at timestamptz not null default now()
);
create index stop_status_events_idx on stop_status_events(project_id, stop_id, at);

create table location_updates (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  device_id uuid not null references devices(id) on delete cascade,
  role text not null,
  lat double precision not null,
  lon double precision not null,
  device_time timestamptz not null,       -- vom Gerät gemeldet
  received_at timestamptz not null,       -- Serverempfang
  accuracy_m double precision,
  speed_mps double precision,
  heading_deg double precision,
  altitude_m double precision,
  battery_pct double precision,
  source text not null,
  accepted boolean not null,
  flags text[] not null default '{}',
  reason text,
  route_version_id uuid references route_versions(id) on delete set null,  -- Zuordnung zum Zeitpunkt des Empfangs
  route_m double precision,
  match_state text,
  offtrack_m double precision
);
create index location_updates_device_time_idx on location_updates(device_id, device_time desc);
create index location_updates_project_time_idx on location_updates(project_id, device_time);

create table latest_device_positions (
  device_id uuid primary key references devices(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  location_update_id uuid not null references location_updates(id) on delete cascade,
  lat double precision not null,
  lon double precision not null,
  device_time timestamptz not null,
  received_at timestamptz not null,
  accuracy_m double precision,
  speed_mps double precision,
  heading_deg double precision,
  battery_pct double precision,
  source text not null
);
create index latest_positions_project_idx on latest_device_positions(project_id);

create table rider_progress (
  project_id uuid primary key references projects(id) on delete cascade,
  route_version_id uuid references route_versions(id) on delete set null,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

create table crew_route_legs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null check (kind in ('planned','live')),
  from_stop_id uuid references stops(id) on delete cascade,
  to_stop_id uuid references stops(id) on delete cascade,
  inputs_hash text not null,
  provider text not null,
  profile text not null,
  ok boolean not null,
  error text,
  geometry jsonb,
  distance_m double precision,
  duration_s double precision,
  traffic_aware boolean not null default false,
  is_demo boolean not null default false,
  from_lat double precision,
  from_lon double precision,
  computed_at timestamptz not null default now()
);
create index crew_route_legs_idx on crew_route_legs(project_id, kind, to_stop_id, computed_at desc);
create unique index crew_route_legs_planned_hash on crew_route_legs(project_id, inputs_hash) where kind = 'planned';

create table messages (
  id uuid primary key,                    -- clientseitig erzeugt → idempotente Synchronisation
  project_id uuid not null references projects(id) on delete cascade,
  sender_user_id uuid references users(id) on delete set null,
  sender_label text not null,
  sender_role text not null,
  code text not null,
  body text,
  stop_id uuid references stops(id) on delete set null,
  created_at timestamptz not null,        -- Erstellzeit auf dem Gerät
  received_at timestamptz not null default now()
);
create index messages_project_idx on messages(project_id, created_at desc);

create table message_acks (
  message_id uuid not null references messages(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table fuel_products (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('gel','chew','drink_mix','electrolyte','water','food','other')),
  carbs_g double precision not null default 0,
  sodium_mg double precision not null default 0,
  fluid_ml double precision not null default 0,
  unit text not null default 'Stk',
  sort_order integer not null default 0
);
create index fuel_products_project_idx on fuel_products(project_id);

create table fuel_plans (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  stop_id uuid references stops(id) on delete cascade,   -- Abschnitt AB diesem Stopp (null = ab Start)
  targets jsonb not null default '{}'::jsonb,            -- Überschreibungen der Projekt-Richtwerte
  notes text,
  updated_at timestamptz not null default now(),
  unique (project_id, stop_id)
);

create table inventory (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  product_id uuid not null references fuel_products(id) on delete cascade,
  initial_qty integer not null default 0,
  unique (project_id, product_id)
);

create table handovers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  stop_id uuid not null references stops(id) on delete cascade,
  product_id uuid references fuel_products(id) on delete set null,
  label text not null,
  planned_qty integer not null default 0,
  actual_qty integer,
  carbs_g double precision not null default 0,
  sodium_mg double precision not null default 0,
  fluid_ml double precision not null default 0,
  confirmed_by uuid references users(id) on delete set null,
  confirmed_at timestamptz
);
create index handovers_stop_idx on handovers(project_id, stop_id);

create table incidents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id) on delete cascade,
  kind text not null,
  note text,
  lat double precision,
  lon double precision,
  route_m double precision,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index incidents_project_idx on incidents(project_id, created_at desc);

create table audit_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid references projects(id) on delete cascade,
  actor_user_id uuid references users(id) on delete set null,
  actor_label text,
  action text not null,
  entity text,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index audit_events_project_idx on audit_events(project_id, at desc);

create table demo_state (
  project_id uuid primary key references projects(id) on delete cascade,
  state jsonb not null,
  updated_at timestamptz not null default now()
);
