-- Gast-Zugänge an den auslösenden Link binden, damit ein Widerruf auch bereits
-- eingelöste Gast-Sitzungen beendet.
alter table memberships add column if not exists guest_link_id uuid references guest_links(id) on delete set null;
create index if not exists memberships_guest_link_idx on memberships(guest_link_id) where guest_link_id is not null;
