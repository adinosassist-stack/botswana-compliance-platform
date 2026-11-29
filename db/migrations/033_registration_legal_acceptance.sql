-- New registrations only; account deletion follows membership cascade.
create table if not exists registration_legal_acceptances(
 tenant_id uuid not null,
 user_id uuid not null,
 terms_version text not null check(length(terms_version) between 1 and 40),
 privacy_version text not null check(length(privacy_version) between 1 and 40),
 terms_sha256 text not null check(terms_sha256 ~ '^[0-9a-f]{64}$'),
 privacy_sha256 text not null check(privacy_sha256 ~ '^[0-9a-f]{64}$'),
 accepted boolean not null default true check(accepted=true),
 accepted_at timestamptz not null default now(),
 primary key(tenant_id,user_id,terms_version,privacy_version),
 foreign key(tenant_id,user_id) references memberships(tenant_id,user_id) on delete cascade
);
create or replace function registration_legal_acceptances_no_update() returns trigger language plpgsql as $$
begin raise exception 'registration_legal_acceptance_immutable'; end;
$$;
drop trigger if exists registration_legal_acceptances_no_update on registration_legal_acceptances;
create trigger registration_legal_acceptances_no_update before update on registration_legal_acceptances
for each row execute function registration_legal_acceptances_no_update();
