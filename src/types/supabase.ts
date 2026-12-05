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

export const SUPABASE_SCHEMA_SQL = `-- Generic-POS-Ledger — Supabase Postgres Schema
create table if not exists public.buyers (
  id text primary key,
  name text not null,
  phone text,
  role text not null check (role in ('AGENT', 'WALK_IN', 'VIP')),
  discount_percent numeric not null default 0,
  rate_factor_t2 integer not null default 80,
  rate_factor_t3 integer not null default 700,
  default_payment_mode text not null default 'CASH',
  allow_credit_overflow boolean not null default true,
  session_budget_limit_khr integer,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.batch_orders (
  id text primary key,
  window_date date not null,
  session text not null check (session in ('PM_1630', 'EV_1830')),
  buyer_id text not null references public.buyers(id),
  buyer_name text not null,
  discount_percent numeric not null default 0,
  rate_factor_t2 integer not null default 80,
  rate_factor_t3 integer not null default 700,
  payment_mode text not null check (payment_mode in ('CASH', 'CREDIT')),
  lines_json jsonb not null,
  total_expanded_entries integer not null,
  gross_total_khr integer not null,
  discount_amount_khr integer not null,
  net_total_khr integer not null,
  paid_amount_khr integer not null default 0,
  status text not null check (status in ('ACTIVE', 'VOIDED')),
  version integer not null default 1,
  revisions_json jsonb not null default '[]'::jsonb,
  void_reason text,
  voided_at timestamptz,
  rollover_from_order_id text,
  settlement_cleared boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_batch_orders_date_session on public.batch_orders(window_date, session);

create table if not exists public.window_results (
  key text primary key,
  window_date date not null,
  session text not null check (session in ('PM_1630', 'EV_1830')),
  posts_json jsonb not null,
  status text not null check (status in ('UNENTERED', 'DRAFT', 'CONFIRMED')),
  source_label text,
  fetched_at timestamptz,
  confirmed_at timestamptz
);

create table if not exists public.ledger_payments (
  id text primary key,
  payment_date date not null,
  buyer_id text not null references public.buyers(id),
  buyer_name text not null,
  amount_khr integer not null,
  direction text not null,
  note text not null,
  created_at timestamptz not null default now()
);`;
