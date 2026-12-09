/**
 * Supabase-ready relational schema types and SQL DDL reference.
 * Allows seamless swap from LocalStorageRepository to SupabaseRepository
 * by configuring VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.
 */

export interface SupabaseDatabase {
  public: {
    Tables: {
      buyers: {
        Row: {
          id: string;
          name: string;
          phone: string | null;
          role: 'AGENT' | 'WALK_IN' | 'VIP';
          discount_percent: number;
          rate_factor_t2: number;
          rate_factor_t3: number;
          default_payment_mode: 'CASH' | 'CREDIT';
          allow_credit_overflow: boolean;
          session_budget_limit_khr: number | null;
          notes: string | null;
          created_at: string;
        };
      };
      batch_orders: {
        Row: {
          id: string;
          window_date: string;
          session: 'PM_1630' | 'EV_1830';
          buyer_id: string;
          buyer_name: string;
          discount_percent: number;
          rate_factor_t2: number;
          rate_factor_t3: number;
          payment_mode: 'CASH' | 'CREDIT';
          lines_json: unknown;
          total_expanded_entries: number;
          gross_total_khr: number;
          discount_amount_khr: number;
          net_total_khr: number;
          paid_amount_khr: number;
          status: 'ACTIVE' | 'VOIDED';
          version: number;
          revisions_json: unknown;
          void_reason: string | null;
          voided_at: string | null;
          rollover_from_order_id: string | null;
          settlement_cleared: boolean;
          created_at: string;
          updated_at: string;
        };
      };
      window_results: {
        Row: {
          key: string;
          window_date: string;
          session: 'PM_1630' | 'EV_1830';
          posts_json: unknown;
          status: 'UNENTERED' | 'DRAFT' | 'CONFIRMED';
          source_label: string | null;
          fetched_at: string | null;
          confirmed_at: string | null;
        };
      };
      ledger_payments: {
        Row: {
          id: string;
          payment_date: string;
          buyer_id: string;
          buyer_name: string;
          amount_khr: number;
          direction: 'COLLECT_CREDIT' | 'PAY_SETTLEMENT' | 'ROLLOVER_APPLIED' | 'REVERSAL';
          note: string;
          created_at: string;
        };
      };
    };
  };
}

export const SUPABASE_SCHEMA_SQL = `-- Generic-POS-Ledger — Normalized Multi-Tenant Supabase Schema (see supabase/migrations/)
-- Uses bigint for all whole-riel KHR amounts, CHECK constraints, and Row Level Security.
-- Apply the full DDL and atomic RPCs from:
--   1) supabase/migrations/202612090001_pos_ledger_schema.sql
--   2) supabase/migrations/202612090002_pos_ledger_rpcs.sql

create table if not exists public.ledger_entities (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  host_name text not null default 'POS Ledger',
  created_at timestamptz not null default now()
);

create table if not exists public.buyers (
  id text not null,
  entity_id uuid not null references public.ledger_entities(id) on delete cascade,
  name text not null,
  phone text,
  role text not null check (role in ('AGENT', 'WALK_IN', 'VIP')),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  rate_factor_t2 numeric(8,2) not null default 80,
  rate_factor_t3 numeric(8,2) not null default 700,
  default_payment_mode text not null default 'CASH',
  allow_credit_overflow boolean not null default true,
  session_budget_limit_khr bigint,
  notes text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (entity_id, id)
);

create table if not exists public.batch_orders (
  id text not null,
  entity_id uuid not null references public.ledger_entities(id) on delete cascade,
  window_date date not null,
  session text not null check (session in ('PM_1630', 'EV_1830')),
  buyer_id text not null,
  buyer_name text not null,
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  rate_factor_t2 numeric(8,2) not null default 80,
  rate_factor_t3 numeric(8,2) not null default 700,
  payment_mode text not null check (payment_mode in ('CASH', 'CREDIT')),
  total_expanded_entries integer not null check (total_expanded_entries > 0),
  gross_total_khr bigint not null check (gross_total_khr > 0),
  discount_amount_khr bigint not null check (discount_amount_khr >= 0 and discount_amount_khr <= gross_total_khr),
  net_total_khr bigint not null check (net_total_khr = gross_total_khr - discount_amount_khr),
  paid_amount_khr bigint not null default 0 check (paid_amount_khr >= 0 and paid_amount_khr <= net_total_khr),
  status text not null check (status in ('ACTIVE', 'VOIDED')),
  version integer not null default 1,
  void_reason text,
  voided_at timestamptz,
  rollover_from_order_id text,
  settlement_cleared boolean not null default false,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (entity_id, id),
  unique (entity_id, idempotency_key)
);

-- Enable RLS on every table (policies defined in supabase/migrations/202612090001_pos_ledger_schema.sql)
alter table public.ledger_entities enable row level security;
alter table public.buyers enable row level security;
alter table public.batch_orders enable row level security;`;
