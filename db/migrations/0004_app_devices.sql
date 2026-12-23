-- Geräte, die sich aus der nativen App (Android/iOS) selbst registrieren
alter table devices drop constraint if exists devices_source_check;
alter table devices add constraint devices_source_check check (source in ('owntracks','traccar','browser','simulation','app'));
