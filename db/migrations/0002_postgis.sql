-- Optionale PostGIS-Erweiterung: räumliche Spalten + GiST-Indizes.
-- Wird nur angewendet, wenn PostGIS auf dem Server verfügbar ist (in PGlite/Demo nicht).
-- Alle sicherheitsrelevanten Berechnungen laufen zusätzlich getestet in TypeScript,
-- damit Demo (ohne PostGIS) und Produktion identische Ergebnisse liefern.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'postgis') then
    execute 'create extension if not exists postgis';
    execute 'alter table location_updates add column geog geography(Point,4326)
             generated always as (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) stored';
    execute 'create index location_updates_geog_idx on location_updates using gist (geog)';
    execute 'alter table stops add column rider_geog geography(Point,4326)
             generated always as (case when rider_lat is null then null else ST_SetSRID(ST_MakePoint(rider_lon, rider_lat), 4326)::geography end) stored';
    execute 'alter table stops add column parking_geog geography(Point,4326)
             generated always as (case when parking_lat is null then null else ST_SetSRID(ST_MakePoint(parking_lon, parking_lat), 4326)::geography end) stored';
    execute 'create index stops_rider_geog_idx on stops using gist (rider_geog)';
    execute 'create index stops_parking_geog_idx on stops using gist (parking_geog)';
    execute 'alter table route_versions add column geom geometry(MultiLineStringZ,4326)';
    execute 'create index route_versions_geom_idx on route_versions using gist (geom)';
    execute 'alter table route_pois add column geog geography(Point,4326)
             generated always as (ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography) stored';
    execute 'create index route_pois_geog_idx on route_pois using gist (geog)';
  else
    raise notice 'PostGIS nicht verfügbar – räumliche Spalten werden übersprungen.';
  end if;
end $$;
