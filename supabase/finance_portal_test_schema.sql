-- Finance Portal TEST DATABASE structure (structure only, NO data except fixed reference lists).
-- Generated 14 Dec 2026 from the live database with pg_dump --schema-only, excluding the salary/payroll tables
-- (staff_salary_records, payroll_grades, salary_access_log, hr_salary_access_grants) so Fouzan's test project never holds them.
-- Load into an EMPTY Supabase project (SQL editor or psql). Needs the usual Supabase 'auth' schema, which a new project already has.
-- Then run supabase/finance_portal_test_seed.sql for the fake people and data. Never load this into the live project.
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--



--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: company_figures_after_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.company_figures_after_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.value IS DISTINCT FROM OLD.value THEN
    INSERT INTO public.company_figure_history (figure_key, kind, old_value, new_value, changed_by)
    VALUES (NEW.key, 'value', OLD.value, NEW.value, NEW.updated_by);
  END IF;
  IF NEW.approved_value IS DISTINCT FROM OLD.approved_value THEN
    INSERT INTO public.company_figure_history (figure_key, kind, old_value, new_value, changed_by)
    VALUES (NEW.key, 'approved_value', OLD.approved_value, NEW.approved_value, NEW.approved_by);
    -- Only a CHANGE to a figure that was already approved flags the texts that quote it. The first approval (OLD.approved_value IS NULL)
    -- is not a change, so it never sets needs_review. needs_review is a flag for people only: press releases read approved_text.
    IF OLD.approved_value IS NOT NULL THEN
      UPDATE public.company_profile_texts SET needs_review = true
       WHERE NEW.key = ANY (figure_keys) AND approved_text IS NOT NULL;
    END IF;
  END IF;
  RETURN NEW;
END $$;


--
-- Name: fp_block_delete(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fp_block_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Finance Portal records cannot be deleted (table %). Cancel or deactivate instead.', TG_TABLE_NAME;
END; $$;


--
-- Name: fp_block_update(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fp_block_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Finance Portal audit records cannot be edited (table %).', TG_TABLE_NAME;
END; $$;


--
-- Name: fp_documents_void_only(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fp_documents_void_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (to_jsonb(NEW) - 'voided_at' - 'voided_by') IS DISTINCT FROM (to_jsonb(OLD) - 'voided_at' - 'voided_by') THEN
    RAISE EXCEPTION 'Finance Portal documents cannot be edited; a wrong file can only be voided.';
  END IF;
  IF OLD.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'This document is already voided.';
  END IF;
  RETURN NEW;
END; $$;


--
-- Name: fp_requests_lock_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fp_requests_lock_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.locked THEN
    RAISE EXCEPTION 'Request FP-% is paid and locked; it cannot be changed.', OLD.number;
  END IF;
  RETURN NEW;
END; $$;


--
-- Name: increment_lookup_usage(uuid, date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.increment_lookup_usage(p_user_id uuid, p_date date) RETURNS void
    LANGUAGE sql
    AS $$
  INSERT INTO sd_lookup_usage(user_id, lookup_date, used_count, updated_at)
  VALUES (p_user_id, p_date, 1, now())
  ON CONFLICT (user_id, lookup_date)
  DO UPDATE SET used_count = sd_lookup_usage.used_count + 1, updated_at = now();
$$;


--
-- Name: replace_session_speakers(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.replace_session_speakers(p_session_id uuid, p_event_id uuid, p_speakers jsonb) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM event_agenda_sessions WHERE id = p_session_id AND event_id = p_event_id) THEN
    RAISE EXCEPTION 'session % does not belong to event %', p_session_id, p_event_id USING ERRCODE = 'P0002';
  END IF;
  -- every speaker must belong to the same event
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_speakers) AS x(speaker_id uuid)
    WHERE NOT EXISTS (SELECT 1 FROM event_speakers s WHERE s.id = x.speaker_id AND s.event_id = p_event_id)
  ) THEN
    RAISE EXCEPTION 'speaker does not belong to event %', p_event_id USING ERRCODE = 'P0002';
  END IF;
  DELETE FROM event_agenda_session_speakers WHERE session_id = p_session_id;
  INSERT INTO event_agenda_session_speakers (session_id, speaker_id, role_tag_id, order_index)
  SELECT p_session_id, x.speaker_id, COALESCE(x.role_tag_id, ''), COALESCE(x.order_index, ord::int - 1)
  FROM ROWS FROM (jsonb_to_recordset(p_speakers) AS (speaker_id uuid, role_tag_id text, order_index int)) WITH ORDINALITY AS x(speaker_id, role_tag_id, order_index, ord);
END;
$$;


--
-- Name: rls_auto_enable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.rls_auto_enable() RETURNS event_trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


--
-- Name: task_manager_set_assigned_to_changed_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.task_manager_set_assigned_to_changed_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.assigned_to_changed_at := now();
  ELSIF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    NEW.assigned_to_changed_at := now();
  ELSE
    NEW.assigned_to_changed_at := OLD.assigned_to_changed_at;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: update_event_website_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_event_website_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin new.updated_at = now(); return new; end; $$;


--
-- Name: update_platform_reviews_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_platform_reviews_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
  begin
    new.updated_at = now();
    return new;
  end;
  $$;


--
-- Name: video_job_log(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.video_job_log(p_job uuid, p_line text) RETURNS void
    LANGUAGE sql
    AS $$
  update video_jobs
  set log = (
    select coalesce(jsonb_agg(e order by i), '[]'::jsonb)
    from jsonb_array_elements(coalesce(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'line', p_line))) with ordinality as t(e, i)
    where i > jsonb_array_length(coalesce(log, '[]'::jsonb)) + 1 - 200
  )
  where id = p_job;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: access_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.access_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    tool_key text NOT NULL,
    from_path text,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    handled_by uuid,
    handled_at timestamp with time zone,
    note text,
    granted_until timestamp with time zone,
    revoked_at timestamp with time zone,
    revoked_reason text,
    CONSTRAINT access_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'granted'::text, 'denied'::text, 'expired'::text, 'revoked'::text])))
);


--
-- Name: access_role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.access_role_permissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    role_id uuid NOT NULL,
    permission_key text NOT NULL
);


--
-- Name: access_roles_catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.access_roles_catalog (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    event_id uuid,
    is_system boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: active_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.active_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    tool_key text NOT NULL,
    event_id uuid,
    tool_record_id text,
    display_label text NOT NULL,
    status_text text,
    last_updated timestamp with time zone DEFAULT now() NOT NULL,
    shared_with_team boolean DEFAULT false NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: active_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.active_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    ip text,
    user_agent text,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: alert_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_recipients (
    alert_type text NOT NULL,
    staff_id uuid NOT NULL,
    email boolean DEFAULT true NOT NULL,
    bell boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: announcement_approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.announcement_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    announcement_id uuid NOT NULL,
    approver_id uuid,
    approver_role text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    comments text,
    actioned_at timestamp with time zone,
    notified_at timestamp with time zone,
    approval_token text,
    token_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    layer text DEFAULT 'internal'::text NOT NULL,
    external_name text,
    external_email text,
    cc_emails text[],
    sent_by_name text,
    sent_by_email text,
    CONSTRAINT announcement_approvals_layer_check CHECK ((layer = ANY (ARRAY['internal'::text, 'external'::text, 'client'::text]))),
    CONSTRAINT announcement_approvals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'approved_with_comments'::text, 'changes_requested'::text])))
);


--
-- Name: announcement_client_approval_cc; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.announcement_client_approval_cc (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    parent_approval_id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    comments text,
    actioned_at timestamp with time zone,
    notified_at timestamp with time zone,
    approval_token text NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT announcement_client_approval_cc_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'approved_with_comments'::text, 'changes_requested'::text])))
);


--
-- Name: announcement_external_approval_cc; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.announcement_external_approval_cc (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    parent_approval_id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    comments text,
    actioned_at timestamp with time zone,
    notified_at timestamp with time zone,
    approval_token text NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT announcement_external_approval_cc_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'approved_with_comments'::text, 'changes_requested'::text])))
);


--
-- Name: assistant_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.assistant_usage (
    staff_id uuid NOT NULL,
    usage_date date DEFAULT CURRENT_DATE NOT NULL,
    count integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: badge_approval_closed_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_approval_closed_links (
    token text NOT NULL,
    batch_name text,
    event_name text,
    sent_by_name text,
    reason text DEFAULT 'batch_deleted'::text NOT NULL,
    closed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: badge_approval_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_approval_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    umbrella_id uuid,
    name text NOT NULL,
    email text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT badge_approval_contacts_one_owner CHECK (((event_id IS NOT NULL) <> (umbrella_id IS NOT NULL)))
);


--
-- Name: badge_approval_decisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_approval_decisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    item_id uuid NOT NULL,
    comment text,
    rejected boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: badge_approval_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_approval_recipients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    token text NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    notified_at timestamp with time zone,
    reminder_count integer DEFAULT 0 NOT NULL,
    last_reminder_at timestamp with time zone,
    last_opened_at timestamp with time zone
);


--
-- Name: badge_approval_rounds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_approval_rounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    message text,
    badges integer NOT NULL,
    sent_by uuid,
    sent_by_name text,
    sent_by_email text,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by_name text,
    resolved_by_email text,
    rejected_count integer DEFAULT 0 NOT NULL,
    comment_count integer DEFAULT 0 NOT NULL,
    client_note text,
    CONSTRAINT badge_approval_rounds_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'approved_with_comments'::text, 'withdrawn'::text])))
);


--
-- Name: badge_batch_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_batch_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    speaker_id uuid,
    "position" integer DEFAULT 0 NOT NULL,
    name text,
    title text,
    company text,
    country text,
    photo_url text,
    photo_head_box jsonb,
    overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    flags jsonb DEFAULT '[]'::jsonb NOT NULL,
    approved boolean DEFAULT false NOT NULL,
    removed boolean DEFAULT false NOT NULL,
    preview_url text,
    preview_stale boolean DEFAULT true NOT NULL,
    vip_id uuid,
    client_rejected boolean DEFAULT false NOT NULL,
    client_comment text,
    edited_after_approval_at timestamp with time zone,
    moved_to_batch_id uuid
);


--
-- Name: badge_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    variant_id text NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    template_snapshot jsonb NOT NULL,
    pdf_versions jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_by uuid,
    approved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    approved_at timestamp with time zone,
    client_approval_waived_at timestamp with time zone,
    client_approval_waived_by text,
    quantity integer,
    CONSTRAINT badge_batches_quantity_check CHECK (((quantity IS NULL) OR ((quantity >= 1) AND (quantity <= 5000)))),
    CONSTRAINT badge_batches_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'review'::text, 'approved'::text])))
);


--
-- Name: badge_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'processing'::text NOT NULL,
    progress_done integer DEFAULT 0 NOT NULL,
    progress_total integer DEFAULT 0 NOT NULL,
    error_message text,
    result jsonb,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT badge_jobs_kind_check CHECK ((kind = ANY (ARRAY['render'::text, 'pdf'::text]))),
    CONSTRAINT badge_jobs_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'done'::text, 'error'::text])))
);


--
-- Name: badge_print_dispatches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.badge_print_dispatches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    pdf_version integer NOT NULL,
    pdf_key text NOT NULL,
    badges integer NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    requested_by uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    request_note text,
    vendor_id uuid,
    sent_by uuid,
    sent_at timestamp with time zone,
    first_downloaded_at timestamp with time zone,
    last_downloaded_at timestamp with time zone,
    download_count integer DEFAULT 0 NOT NULL,
    printed_confirmed_at timestamp with time zone,
    printed_confirmed_by uuid,
    printed_note text,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    CONSTRAINT badge_print_dispatches_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'sent'::text, 'downloaded'::text, 'printed'::text, 'revoked'::text])))
);


--
-- Name: bd_workspace_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bd_workspace_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    role text DEFAULT 'member'::text,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bd_workspace_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'member'::text, 'viewer'::text])))
);


--
-- Name: bd_workspaces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bd_workspaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text,
    client_name text,
    client_country text,
    event_name text,
    event_type text,
    status text DEFAULT 'active'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bd_workspaces_event_type_check CHECK ((event_type = ANY (ARRAY['managed'::text, 'bespoke'::text, 'tender'::text, 'other'::text]))),
    CONSTRAINT bd_workspaces_status_check CHECK ((status = ANY (ARRAY['active'::text, 'won'::text, 'lost'::text, 'pending'::text, 'withdrawn'::text])))
);


--
-- Name: bespoke_delegates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bespoke_delegates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    name text NOT NULL,
    company text,
    title text,
    industry text,
    email text,
    phone text,
    linkedin_url text,
    source text DEFAULT 'client_wishlist'::text,
    priority text DEFAULT 'nice_to_have'::text,
    stage text DEFAULT 'sourced'::text,
    last_contacted_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: bespoke_projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bespoke_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    client_company text NOT NULL,
    client_contact_name text,
    client_contact_email text,
    client_contact_phone text,
    contract_value numeric(12,2) DEFAULT 0,
    contract_signed_date date,
    title text NOT NULL,
    format text DEFAULT 'physical'::text NOT NULL,
    event_date date,
    event_time time without time zone,
    city text,
    venue text,
    target_delegate_count integer DEFAULT 25,
    target_delegate_profile text,
    current_phase integer DEFAULT 1,
    phase_status text DEFAULT 'initiation'::text,
    commercial_lead_id uuid,
    marketing_lead_id uuid,
    delegate_lead_id uuid,
    operations_lead_id uuid,
    design_lead_id uuid,
    production_advisor_id uuid,
    brief_status text DEFAULT 'pending'::text,
    brief_data jsonb DEFAULT '{}'::jsonb,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    webinar_platform character varying(50),
    webinar_link text,
    client_assets_url text,
    commercial_lead_manual character varying(255),
    marketing_lead_manual character varying(255),
    delegate_lead_manual character varying(255),
    operations_lead_manual character varying(255),
    primary_goal text,
    key_themes text,
    icp_job_titles text[],
    icp_industries text[],
    icp_geographies text[],
    target_accounts_list text,
    client_approver_name character varying(100),
    client_approver_email character varying(255),
    speakers jsonb DEFAULT '[]'::jsonb,
    agenda jsonb DEFAULT '[]'::jsonb,
    registration_questions jsonb DEFAULT '[]'::jsonb,
    brief_file_url text,
    brief_is_locked boolean DEFAULT false NOT NULL,
    creator_id uuid,
    client_logo_url text,
    brand_guidelines_url text,
    brief_is_submitted boolean DEFAULT false
);


--
-- Name: bespoke_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.bespoke_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    phase integer NOT NULL,
    week_number integer,
    assigned_to uuid,
    assigned_role text,
    due_date date,
    status text DEFAULT 'pending'::text,
    notes text,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    assigned_team text,
    CONSTRAINT bespoke_tasks_assigned_team_check CHECK (((assigned_team IS NULL) OR (assigned_team = ANY (ARRAY['Commercial'::text, 'Marketing'::text, 'Delegate Team'::text, 'Operations'::text, 'Design'::text, 'Production'::text, 'DRT'::text, 'Client'::text, 'All Teams'::text]))))
);


--
-- Name: brand_fonts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brand_fonts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    family_name text NOT NULL,
    source text NOT NULL,
    google_font_family text,
    regular_url text NOT NULL,
    bold_url text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    weights jsonb,
    CONSTRAINT brand_fonts_source_check CHECK ((source = ANY (ARRAY['upload'::text, 'google_fonts'::text])))
);


--
-- Name: build_log_enriched; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.build_log_enriched (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commit_sha text NOT NULL,
    author_email text NOT NULL,
    author_name text NOT NULL,
    committed_at timestamp with time zone NOT NULL,
    title text NOT NULL,
    bullets text[] DEFAULT '{}'::text[] NOT NULL,
    raw_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: build_request_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.build_request_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    file_name text NOT NULL,
    storage_path text NOT NULL,
    file_type text NOT NULL,
    file_size_bytes integer NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: build_request_replies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.build_request_replies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    author_id uuid NOT NULL,
    is_admin_reply boolean DEFAULT false NOT NULL,
    message text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: build_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.build_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    submitted_by uuid NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: candidate_applications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.candidate_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    candidate_id uuid NOT NULL,
    requisition_id uuid NOT NULL,
    stage text DEFAULT 'applied'::text NOT NULL,
    ai_score integer,
    ai_summary text,
    ai_strengths text[],
    ai_gaps text[],
    ai_recommendation text,
    applied_at timestamp with time zone DEFAULT now() NOT NULL,
    stage_updated_at timestamp with time zone DEFAULT now() NOT NULL,
    notes text
);


--
-- Name: candidate_emails; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.candidate_emails (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    template text NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_by_id uuid
);


--
-- Name: candidates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.candidates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    full_name text NOT NULL,
    email text NOT NULL,
    phone text,
    linkedin_url text,
    resume_url text,
    resume_text text,
    source text DEFAULT 'direct'::text,
    referred_by_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: canva_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.canva_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    access_token text NOT NULL,
    refresh_token text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: chat_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.chat_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    used_at date DEFAULT CURRENT_DATE NOT NULL,
    count integer DEFAULT 0 NOT NULL
);


--
-- Name: cleaning_cycle_template_global; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cleaning_cycle_template_global (
    id smallint DEFAULT 1 NOT NULL,
    reference_url text,
    target_head_center_x double precision,
    target_head_center_y double precision,
    target_head_height double precision,
    reference_box_width double precision,
    reference_box_height double precision,
    shot_type text,
    prompt text DEFAULT ''::text NOT NULL,
    updated_by text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cleaning_cycle_template_global_id_check CHECK ((id = 1))
);


--
-- Name: commercial_adjusted; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commercial_adjusted (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    adjusted_revenue numeric(14,2) DEFAULT 0 NOT NULL,
    adjusted_staff_cost numeric(14,2) DEFAULT 0 NOT NULL,
    adjusted_direct_cost numeric(14,2) DEFAULT 0 NOT NULL,
    adjusted_overhead numeric(14,2) DEFAULT 0 NOT NULL,
    category_adjustments jsonb DEFAULT '[]'::jsonb NOT NULL,
    revenue_adjustments jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes text,
    adjusted_by uuid,
    adjusted_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: commercial_approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commercial_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    approval_type text DEFAULT 'budget'::text NOT NULL,
    requested_by uuid NOT NULL,
    request_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    threshold_amount numeric(14,2),
    step_1_role text DEFAULT 'bu_head'::text,
    step_1_approver_id uuid,
    step_1_status text DEFAULT 'pending'::text,
    step_1_at timestamp with time zone,
    step_1_note text,
    step_2_role text DEFAULT 'commercial_director'::text,
    step_2_approver_id uuid,
    step_2_status text DEFAULT 'pending'::text,
    step_2_at timestamp with time zone,
    step_2_note text,
    step_3_role text DEFAULT 'finance'::text,
    step_3_approver_id uuid,
    step_3_status text DEFAULT 'pending'::text,
    step_3_at timestamp with time zone,
    step_3_note text,
    step_4_role text DEFAULT 'ceo'::text,
    step_4_approver_id uuid,
    step_4_status text DEFAULT 'pending'::text,
    step_4_at timestamp with time zone,
    step_4_note text,
    current_step integer DEFAULT 1 NOT NULL,
    overall_status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT commercial_approvals_approval_type_check CHECK ((approval_type = ANY (ARRAY['budget'::text, 'cost_change'::text, 'expense'::text, 'closure'::text]))),
    CONSTRAINT commercial_approvals_overall_status_check CHECK ((overall_status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text]))),
    CONSTRAINT commercial_approvals_step_1_status_check CHECK ((step_1_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'skipped'::text]))),
    CONSTRAINT commercial_approvals_step_2_status_check CHECK ((step_2_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'skipped'::text]))),
    CONSTRAINT commercial_approvals_step_3_status_check CHECK ((step_3_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'skipped'::text]))),
    CONSTRAINT commercial_approvals_step_4_status_check CHECK ((step_4_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'skipped'::text])))
);


--
-- Name: commercial_inventory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commercial_inventory (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    category text DEFAULT 'sponsorship'::text NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    unit_price numeric(14,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    reserved integer DEFAULT 0 NOT NULL,
    sold integer DEFAULT 0 NOT NULL,
    total_potential numeric(14,2) GENERATED ALWAYS AS (((quantity)::numeric * unit_price)) STORED,
    total_sold_value numeric(14,2) GENERATED ALWAYS AS (((sold)::numeric * unit_price)) STORED,
    total_pipeline numeric(14,2) GENERATED ALWAYS AS (((reserved)::numeric * unit_price)) STORED,
    notes text,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    subcategory text,
    adjusted_qty integer,
    adjusted_price numeric(14,2),
    CONSTRAINT commercial_inventory_category_check CHECK ((category = ANY (ARRAY['sponsorship'::text, 'exhibition'::text, 'delegate_package'::text, 'media_partner'::text, 'government'::text, 'strategic_partner'::text, 'awards'::text, 'workshop'::text, 'addon'::text, 'other'::text])))
);


--
-- Name: commercial_scenarios; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commercial_scenarios (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    scenario_type text DEFAULT 'expected'::text NOT NULL,
    revenue_adjustments jsonb DEFAULT '[]'::jsonb NOT NULL,
    cost_adjustments jsonb DEFAULT '[]'::jsonb NOT NULL,
    overhead_adjustments jsonb DEFAULT '[]'::jsonb NOT NULL,
    total_revenue numeric(14,2),
    total_cost numeric(14,2),
    net_profit numeric(14,2),
    margin_pct numeric(5,2),
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT commercial_scenarios_scenario_type_check CHECK ((scenario_type = ANY (ARRAY['best'::text, 'expected'::text, 'worst'::text, 'custom'::text])))
);


--
-- Name: commercial_weekly_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commercial_weekly_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    week_start date NOT NULL,
    revenue_target numeric(14,2) DEFAULT 0 NOT NULL,
    revenue_actual numeric(14,2) DEFAULT 0 NOT NULL,
    revenue_pipeline numeric(14,2) DEFAULT 0 NOT NULL,
    direct_costs numeric(14,2) DEFAULT 0 NOT NULL,
    staff_costs numeric(14,2) DEFAULT 0 NOT NULL,
    overhead_costs numeric(14,2) DEFAULT 0 NOT NULL,
    total_costs numeric(14,2) DEFAULT 0 NOT NULL,
    net_position numeric(14,2) DEFAULT 0 NOT NULL,
    margin_pct numeric(5,2) DEFAULT 0,
    gap numeric(14,2) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: company_figure_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_figure_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    figure_key text NOT NULL,
    kind text NOT NULL,
    old_value text,
    new_value text,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_figure_history_kind_check CHECK ((kind = ANY (ARRAY['value'::text, 'approved_value'::text])))
);


--
-- Name: company_figures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_figures (
    key text NOT NULL,
    label text NOT NULL,
    value text DEFAULT ''::text NOT NULL,
    unit text,
    description text,
    source text,
    notes text,
    status text DEFAULT 'draft'::text NOT NULL,
    approved_value text,
    approved_by uuid,
    approved_at timestamp with time zone,
    sort_order integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT company_figures_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending_review'::text, 'approved'::text])))
);


--
-- Name: company_profile_texts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.company_profile_texts (
    key text NOT NULL,
    label text NOT NULL,
    working_text text DEFAULT ''::text NOT NULL,
    approved_text text,
    approved_by uuid,
    approved_at timestamp with time zone,
    figure_keys text[] DEFAULT '{}'::text[] NOT NULL,
    needs_review boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: connected_social_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.connected_social_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    platform text NOT NULL,
    access_token text NOT NULL,
    page_id text,
    account_name text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: content_campaigns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_campaigns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    name text NOT NULL,
    objective text DEFAULT ''::text,
    phase text DEFAULT 'pre_event'::text NOT NULL,
    status text DEFAULT 'planning'::text NOT NULL,
    platforms text[] DEFAULT '{}'::text[],
    posts_per_week jsonb DEFAULT '{}'::jsonb,
    weeks jsonb DEFAULT '[]'::jsonb,
    start_date text,
    duration_weeks integer DEFAULT 4,
    brand_notes text DEFAULT ''::text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT content_campaigns_phase_check CHECK ((phase = ANY (ARRAY['pre_event'::text, 'live_week'::text, 'post_event'::text, 'always_on'::text]))),
    CONSTRAINT content_campaigns_status_check CHECK ((status = ANY (ARRAY['planning'::text, 'active'::text, 'paused'::text, 'completed'::text])))
);


--
-- Name: content_guideline_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_guideline_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    token_hash text NOT NULL,
    label text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    rate_window_started_at timestamp with time zone,
    rate_window_count integer DEFAULT 0 NOT NULL
);


--
-- Name: content_post_analytics; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_post_analytics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    platform text NOT NULL,
    external_post_id text,
    impressions integer DEFAULT 0,
    reach integer DEFAULT 0,
    likes integer DEFAULT 0,
    comments integer DEFAULT 0,
    shares integer DEFAULT 0,
    clicks integer DEFAULT 0,
    engagement_rate numeric(5,2) DEFAULT 0,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: content_post_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_post_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    staff_id uuid,
    staff_name text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: content_posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    campaign_id uuid NOT NULL,
    week_number integer NOT NULL,
    narrative_role text DEFAULT 'Awareness'::text NOT NULL,
    platform text NOT NULL,
    scheduled_date text NOT NULL,
    scheduled_time text DEFAULT '09:00'::text NOT NULL,
    status text DEFAULT 'planned'::text NOT NULL,
    text text DEFAULT ''::text,
    image_url text DEFAULT ''::text,
    image_seed integer,
    published_at timestamp with time zone,
    publish_error text,
    revision_note text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    external_post_id text,
    format text DEFAULT 'social'::text,
    article_headline text,
    article_body text,
    seo_tags text[],
    CONSTRAINT content_posts_format_check CHECK ((format = ANY (ARRAY['social'::text, 'article'::text]))),
    CONSTRAINT content_posts_platform_check CHECK ((platform = ANY (ARRAY['LinkedIn'::text, 'Instagram'::text, 'Facebook'::text, 'Twitter'::text, 'YouTube'::text]))),
    CONSTRAINT content_posts_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'generated'::text, 'approved'::text, 'posted'::text])))
);


--
-- Name: content_research_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_research_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    role text NOT NULL,
    text text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT content_research_messages_role_check CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text])))
);


--
-- Name: content_research_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.content_research_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    tool text NOT NULL,
    item_id uuid,
    staff_id uuid,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: copy_library_bundles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.copy_library_bundles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    umbrella_id uuid,
    org_scope text,
    item_ids uuid[] NOT NULL,
    status text DEFAULT 'sent'::text NOT NULL,
    review_token text NOT NULL,
    sent_by uuid,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    client_comment text,
    CONSTRAINT copy_library_bundles_org_scope_check CHECK ((org_scope = 'trescon'::text)),
    CONSTRAINT copy_library_bundles_owner_check CHECK ((num_nonnulls(event_id, umbrella_id, org_scope) = 1)),
    CONSTRAINT copy_library_bundles_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'approved'::text, 'changes_requested'::text])))
);


--
-- Name: copy_library_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.copy_library_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid,
    owner text NOT NULL,
    asset_key text,
    action text NOT NULL,
    before jsonb,
    after jsonb,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: copy_library_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.copy_library_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    umbrella_id uuid,
    org_scope text,
    asset_key text NOT NULL,
    variant_length text NOT NULL,
    variant_phase text NOT NULL,
    working_text text DEFAULT ''::text NOT NULL,
    approved_text text,
    approved_version integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    source text DEFAULT 'generated'::text NOT NULL,
    source_refs jsonb DEFAULT '[]'::jsonb NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    client_bundle_id uuid,
    review_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT copy_library_items_org_scope_check CHECK ((org_scope = 'trescon'::text)),
    CONSTRAINT copy_library_items_owner_check CHECK ((num_nonnulls(event_id, umbrella_id, org_scope) = 1)),
    CONSTRAINT copy_library_items_source_check CHECK ((source = ANY (ARRAY['generated'::text, 'manual'::text, 'from_doc'::text]))),
    CONSTRAINT copy_library_items_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'in_internal_review'::text, 'pending_client'::text, 'approved'::text, 'needs_review'::text, 'edited_since_approval'::text]))),
    CONSTRAINT copy_library_items_variant_length_check CHECK ((variant_length = ANY (ARRAY['one_liner'::text, 'short'::text, 'medium'::text, 'long'::text, 'x'::text, 'n/a'::text]))),
    CONSTRAINT copy_library_items_variant_phase_check CHECK ((variant_phase = ANY (ARRAY['pre'::text, 'post'::text, 'any'::text])))
);


--
-- Name: copy_library_usages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.copy_library_usages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    version integer NOT NULL,
    consumer_type text NOT NULL,
    consumer_id text,
    mode text NOT NULL,
    used_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT copy_library_usages_mode_check CHECK ((mode = ANY (ARRAY['live'::text, 'sent'::text])))
);


--
-- Name: copy_library_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.copy_library_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    version integer NOT NULL,
    text text NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: corporate_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.corporate_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    allocation_type text DEFAULT 'percentage'::text NOT NULL,
    percentage numeric(5,2) DEFAULT 0,
    fixed_amount numeric(14,2) DEFAULT 0,
    description text,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT corporate_allocations_allocation_type_check CHECK ((allocation_type = ANY (ARRAY['percentage'::text, 'fixed'::text])))
);


--
-- Name: corporate_brand_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.corporate_brand_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category text NOT NULL,
    name text NOT NULL,
    subcategory text,
    file_url text,
    vector_url text,
    format text,
    metadata jsonb DEFAULT '{}'::jsonb,
    display_order integer DEFAULT 0,
    source text DEFAULT 'manual'::text NOT NULL,
    source_guidelines_id uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT corporate_brand_assets_category_check CHECK ((category = ANY (ARRAY['logo'::text, 'color'::text, 'font'::text, 'pattern'::text, 'voice'::text, 'collateral_reference'::text, 'template'::text]))),
    CONSTRAINT corporate_brand_assets_source_check CHECK ((source = ANY (ARRAY['pdf_import'::text, 'manual'::text])))
);


--
-- Name: corporate_brand_guidelines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.corporate_brand_guidelines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    title text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    superseded_by uuid,
    source_url text,
    canva_url text,
    raw_text text,
    structured_json jsonb,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT corporate_brand_guidelines_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'live'::text, 'superseded'::text])))
);


--
-- Name: course_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    course_id uuid NOT NULL,
    due_date date,
    status text DEFAULT 'pending'::text NOT NULL,
    assigned_by uuid,
    completed_at timestamp with time zone,
    notes text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT course_assignments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'completed'::text, 'waived'::text])))
);


--
-- Name: course_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    course_id uuid NOT NULL,
    answers jsonb DEFAULT '{}'::jsonb,
    score integer,
    passed boolean,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    questions_served jsonb DEFAULT '[]'::jsonb,
    task_submission text,
    time_spent_seconds integer DEFAULT 0,
    authenticity_flag boolean DEFAULT false
);


--
-- Name: course_completions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.course_completions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    course_id uuid NOT NULL,
    score integer,
    passed boolean,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    attempt_count integer DEFAULT 1,
    test_score integer
);


--
-- Name: courses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.courses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    subtitle text,
    overview text,
    track text DEFAULT 'foundation'::text NOT NULL,
    level text DEFAULT 'beginner'::text NOT NULL,
    category text,
    estimated_time text,
    tasks jsonb DEFAULT '[]'::jsonb,
    quiz_questions jsonb DEFAULT '[]'::jsonb,
    pass_score integer DEFAULT 60,
    is_published boolean DEFAULT false NOT NULL,
    is_mandatory boolean DEFAULT false NOT NULL,
    suggested_by_id uuid,
    suggested_by_name text,
    suggested_by_role text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    question_bank jsonb DEFAULT '[]'::jsonb,
    status text DEFAULT 'published'::text,
    tier_level text,
    dept_tags text[] DEFAULT '{}'::text[],
    estimated_minutes integer,
    tool_name text,
    source text DEFAULT 'curated'::text,
    read_content text,
    task_steps jsonb DEFAULT '[]'::jsonb,
    questions jsonb DEFAULT '[]'::jsonb,
    CONSTRAINT courses_level_check CHECK ((level = ANY (ARRAY['beginner'::text, 'intermediate'::text, 'advanced'::text]))),
    CONSTRAINT courses_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT courses_track_check CHECK ((track = ANY (ARRAY['foundation'::text, 'adoption'::text, 'advanced'::text])))
);


--
-- Name: creative_render_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.creative_render_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    agenda_session_id uuid,
    speaker_id uuid,
    kind text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    error text,
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    claimed_at timestamp with time zone,
    finished_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT creative_render_jobs_kind_check CHECK ((kind = 'lower_third'::text)),
    CONSTRAINT creative_render_jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text])))
);


--
-- Name: credential_rotations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credential_rotations (
    credential_id text NOT NULL,
    last_rotated_at timestamp with time zone DEFAULT now() NOT NULL,
    rotated_by text,
    note text
);


--
-- Name: crm_companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crm_companies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    domain text,
    name text NOT NULL,
    website text,
    property_values jsonb DEFAULT '{}'::jsonb NOT NULL,
    hubspot_company_id text,
    hubspot_last_synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    description text,
    logo_url text
);


--
-- Name: crm_company_event_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crm_company_event_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    company_id uuid NOT NULL,
    event_id uuid NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: crm_contact_dne_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crm_contact_dne_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contact_id uuid NOT NULL,
    action text NOT NULL,
    reason text,
    source text DEFAULT 'manual'::text NOT NULL,
    changed_by text,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT crm_contact_dne_log_action_check CHECK ((action = ANY (ARRAY['set'::text, 'cleared'::text])))
);


--
-- Name: crm_contact_event_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crm_contact_event_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contact_id uuid NOT NULL,
    event_id uuid NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: crm_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crm_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text,
    first_name text,
    last_name text,
    linkedin_url text,
    company_id uuid,
    property_values jsonb DEFAULT '{}'::jsonb NOT NULL,
    hubspot_contact_id text,
    hubspot_last_synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    bio text,
    photo_url text,
    do_not_email boolean DEFAULT false NOT NULL,
    dne_reason text,
    dne_source text,
    dne_set_by text,
    dne_set_at timestamp with time zone,
    email_status text DEFAULT 'ok'::text NOT NULL,
    email_status_source text,
    email_status_at timestamp with time zone,
    CONSTRAINT crm_contacts_dne_reason_check CHECK (((dne_reason IS NULL) OR (dne_reason = ANY (ARRAY['asked_to_stop'::text, 'bounced'::text, 'left_company'::text, 'client_request'::text, 'other'::text])))),
    CONSTRAINT crm_contacts_dne_source_check CHECK (((dne_source IS NULL) OR (dne_source = ANY (ARRAY['manual'::text, 'reply'::text])))),
    CONSTRAINT crm_contacts_email_status_check CHECK ((email_status = ANY (ARRAY['ok'::text, 'bounced'::text, 'invalid'::text, 'review'::text])))
);


--
-- Name: crm_properties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crm_properties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_type text NOT NULL,
    property_key text NOT NULL,
    label text NOT NULL,
    field_type text DEFAULT 'text'::text NOT NULL,
    group_id uuid,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_required boolean DEFAULT false NOT NULL,
    hubspot_property_name text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT crm_properties_entity_type_check CHECK ((entity_type = ANY (ARRAY['contact'::text, 'company'::text])))
);


--
-- Name: crm_property_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.crm_property_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_type text NOT NULL,
    key text NOT NULL,
    label text NOT NULL,
    order_index integer DEFAULT 0 NOT NULL,
    CONSTRAINT crm_property_groups_entity_type_check CHECK ((entity_type = ANY (ARRAY['contact'::text, 'company'::text])))
);


--
-- Name: dept_course_gen_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dept_course_gen_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    status text DEFAULT 'processing'::text NOT NULL,
    department text NOT NULL,
    tier_level text NOT NULL,
    count integer NOT NULL,
    courses jsonb,
    errors jsonb,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT dept_course_gen_jobs_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'done'::text, 'error'::text])))
);


--
-- Name: doc_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.doc_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key text NOT NULL,
    label text NOT NULL,
    slug_prefix text NOT NULL,
    requires_event_attribution boolean DEFAULT false NOT NULL,
    supports_expiry boolean DEFAULT false NOT NULL,
    default_visibility text DEFAULT 'internal'::text NOT NULL,
    allowed_formats text[] DEFAULT ARRAY['file'::text, 'link'::text] NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    requires_client_attribution boolean DEFAULT false NOT NULL,
    CONSTRAINT doc_types_allowed_formats_check CHECK (((allowed_formats <@ ARRAY['file'::text, 'link'::text]) AND (array_length(allowed_formats, 1) > 0))),
    CONSTRAINT doc_types_default_visibility_check CHECK ((default_visibility = ANY (ARRAY['public'::text, 'internal'::text]))),
    CONSTRAINT doc_types_slug_prefix_check CHECK ((slug_prefix ~ '^[a-z0-9-]+$'::text))
);


--
-- Name: docuhub_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.docuhub_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid,
    action text NOT NULL,
    actor_id uuid,
    actor_tier text,
    details jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT docuhub_audit_log_action_check CHECK ((action = ANY (ARRAY['created'::text, 'updated'::text, 'deleted'::text, 'restored'::text]))),
    CONSTRAINT docuhub_audit_log_actor_tier_check CHECK ((actor_tier = ANY (ARRAY['owner'::text, 'user'::text, 'admin'::text, 'super_admin'::text])))
);


--
-- Name: docuhub_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.docuhub_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    doc_type_id uuid NOT NULL,
    title text NOT NULL,
    slug text NOT NULL,
    format text NOT NULL,
    object_key text,
    external_url text,
    original_filename text,
    file_size_bytes bigint,
    mime_type text,
    visibility text DEFAULT 'internal'::text NOT NULL,
    event_id uuid,
    event_label text,
    event_venue text,
    link_expires_at timestamp with time zone,
    description text,
    is_active boolean DEFAULT true NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    uploaded_by uuid NOT NULL,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    event_type text,
    event_start_date date,
    event_end_date date,
    event_city text,
    event_country text,
    series text,
    event_format text,
    event_region text,
    client_name text,
    owner_staff_id uuid,
    CONSTRAINT docuhub_documents_event_format_check CHECK ((event_format = ANY (ARRAY['virtual'::text, 'in_person'::text, 'hybrid'::text]))),
    CONSTRAINT docuhub_documents_event_type_check CHECK ((event_type = ANY (ARRAY['managed'::text, 'signature'::text, 'bespoke'::text]))),
    CONSTRAINT docuhub_documents_format_check CHECK ((format = ANY (ARRAY['file'::text, 'link'::text]))),
    CONSTRAINT docuhub_documents_slug_check CHECK ((slug ~ '^[a-z0-9-]+$'::text)),
    CONSTRAINT docuhub_documents_visibility_check CHECK ((visibility = ANY (ARRAY['public'::text, 'internal'::text]))),
    CONSTRAINT docuhub_format_fields CHECK ((((format = 'file'::text) AND (object_key IS NOT NULL) AND (external_url IS NULL)) OR ((format = 'link'::text) AND (external_url IS NOT NULL) AND (object_key IS NULL))))
);


--
-- Name: documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    staff_id uuid,
    title text NOT NULL,
    type text,
    file_url text,
    status text DEFAULT 'pending'::text,
    pilot_use boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    is_active boolean DEFAULT true,
    word_count integer DEFAULT 0,
    document_group_id uuid,
    version integer DEFAULT 1 NOT NULL,
    version_note text,
    superseded_by uuid,
    source_url text,
    workspace_id uuid,
    extracted_text text,
    visibility text DEFAULT 'all'::text,
    uploaded_by uuid,
    submitted_by uuid,
    reviewed_by uuid,
    review_note text,
    layer text DEFAULT 'general'::text,
    department text DEFAULT 'all'::text,
    min_level text DEFAULT 'all'::text,
    ai_reasoning text,
    confidence integer DEFAULT 70,
    flagged boolean DEFAULT false,
    doc_category text DEFAULT 'uncategorised'::text,
    CONSTRAINT documents_doc_category_check CHECK ((doc_category = ANY (ARRAY['event_intelligence'::text, 'business_development'::text, 'project_management'::text, 'marketing'::text, 'company_knowledge'::text, 'external_owned'::text, 'external_partner'::text, 'external_press'::text, 'uncategorised'::text])))
);


--
-- Name: documents_live; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.documents_live AS
 SELECT id,
    event_id,
    staff_id,
    title,
    type,
    file_url,
    status,
    pilot_use,
    created_at,
    is_active,
    word_count,
    document_group_id,
    version,
    version_note,
    superseded_by,
    source_url,
    workspace_id
   FROM public.documents
  WHERE ((superseded_by IS NULL) AND (status = 'live'::text) AND (is_active = true));


--
-- Name: email_campaign_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_campaign_recipients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    campaign_id uuid NOT NULL,
    contact_id uuid,
    speaker_id uuid,
    name text NOT NULL,
    greeting_name text,
    pronoun_style text,
    mode text DEFAULT 'own'::text NOT NULL,
    to_email text NOT NULL,
    cc_emails text[] DEFAULT '{}'::text[] NOT NULL,
    sender_email text,
    sender_name text,
    status text DEFAULT 'queued'::text NOT NULL,
    skip_reason text,
    error text,
    claimed_at timestamp with time zone,
    sent_at timestamp with time zone,
    graph_message_id text,
    conversation_id text,
    reply_type text DEFAULT 'none'::text NOT NULL,
    reply_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    bounce_kind text,
    stop_requested boolean DEFAULT false NOT NULL,
    company text,
    role text,
    CONSTRAINT email_campaign_recipients_bounce_kind_check CHECK (((bounce_kind IS NULL) OR (bounce_kind = ANY (ARRAY['hard'::text, 'soft'::text])))),
    CONSTRAINT email_campaign_recipients_mode_check CHECK ((mode = ANY (ARRAY['own'::text, 'assistant'::text]))),
    CONSTRAINT email_campaign_recipients_reply_type_check CHECK ((reply_type = ANY (ARRAY['none'::text, 'reply'::text, 'bounce'::text, 'auto_reply'::text]))),
    CONSTRAINT email_campaign_recipients_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'skipped'::text])))
);


--
-- Name: email_campaigns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_campaigns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    event_id uuid NOT NULL,
    audience_type text DEFAULT 'speaker'::text NOT NULL,
    template_id uuid,
    subject text NOT NULL,
    body_html text NOT NULL,
    polished boolean DEFAULT false NOT NULL,
    original_html text,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    list_id uuid,
    list_filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    allow_assistant boolean DEFAULT false NOT NULL,
    sender_mode text DEFAULT 'me'::text NOT NULL,
    sender_staff_id uuid,
    owner_staff_id uuid,
    thread_mode text DEFAULT 'new'::text NOT NULL,
    status text DEFAULT 'sending'::text NOT NULL,
    scheduled_for timestamp with time zone,
    recipient_count integer DEFAULT 0 NOT NULL,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    field_values jsonb DEFAULT '{}'::jsonb NOT NULL,
    audience_pinned uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    audience_excluded uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    timezone text,
    last_reminder_at timestamp with time zone,
    heads_up_sent_at timestamp with time zone,
    summary_sent_at timestamp with time zone,
    released_at timestamp with time zone,
    pace_hours integer,
    draft_state jsonb DEFAULT '{}'::jsonb NOT NULL,
    template_review jsonb,
    template_nudged_at timestamp with time zone,
    CONSTRAINT email_campaigns_pace_hours_check CHECK (((pace_hours IS NULL) OR ((pace_hours >= 1) AND (pace_hours <= 72)))),
    CONSTRAINT email_campaigns_sender_mode_check CHECK ((sender_mode = ANY (ARRAY['me'::text, 'speaker_producer'::text]))),
    CONSTRAINT email_campaigns_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'scheduled'::text, 'sending'::text, 'sent'::text, 'cancelled'::text]))),
    CONSTRAINT email_campaigns_thread_mode_check CHECK ((thread_mode = ANY (ARRAY['new'::text, 'speaker_thread'::text])))
);


--
-- Name: email_lists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_lists (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    audience_type text DEFAULT 'speaker'::text NOT NULL,
    filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    pinned_contact_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    excluded_contact_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    allow_assistant boolean DEFAULT false NOT NULL,
    event_id uuid,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    list_type text DEFAULT 'active'::text NOT NULL,
    members text[] DEFAULT '{}'::text[] NOT NULL,
    description text,
    CONSTRAINT email_lists_list_type_check CHECK ((list_type = ANY (ARRAY['static'::text, 'active'::text])))
);


--
-- Name: email_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid,
    email_type text NOT NULL,
    success boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: email_mailbox_scans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_mailbox_scans (
    mailbox text NOT NULL,
    last_scan_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error text,
    messages_seen integer DEFAULT 0 NOT NULL
);


--
-- Name: email_template_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_template_reviews (
    template_id uuid NOT NULL,
    event_id uuid NOT NULL,
    reviewed_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_by text,
    reference_version integer,
    template_updated_at timestamp with time zone
);


--
-- Name: email_template_sends; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_template_sends (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id uuid NOT NULL,
    send_type text DEFAULT 'test'::text NOT NULL,
    to_email text NOT NULL,
    subject text NOT NULL,
    status text NOT NULL,
    error_message text,
    sent_by uuid,
    sent_at timestamp with time zone DEFAULT now(),
    CONSTRAINT email_template_sends_send_type_check CHECK ((send_type = ANY (ARRAY['test'::text, 'live'::text]))),
    CONSTRAINT email_template_sends_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'failed'::text])))
);


--
-- Name: email_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    description text,
    category text DEFAULT 'general'::text NOT NULL,
    subject text NOT NULL,
    body_html text NOT NULL,
    variable_hints jsonb DEFAULT '[]'::jsonb NOT NULL,
    header_image_url text,
    header_alt_text text DEFAULT 'Trescon'::text,
    sender_name text NOT NULL,
    sender_email text NOT NULL,
    sender_staff_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    header_base_image_url text,
    header_overlay_text text,
    event_id uuid,
    kind text,
    audience_type text,
    required_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    parent_template_id uuid,
    is_shared boolean DEFAULT false NOT NULL,
    allow_assistant boolean DEFAULT false NOT NULL,
    default_sender_mode text,
    default_audience text,
    CONSTRAINT email_templates_default_audience_check CHECK (((default_audience IS NULL) OR (default_audience = ANY (ARRAY['confirmed'::text, 'spoke'::text, 'confirmed_or_spoke'::text])))),
    CONSTRAINT email_templates_default_sender_mode_check CHECK (((default_sender_mode IS NULL) OR (default_sender_mode = ANY (ARRAY['me'::text, 'speaker_producer'::text])))),
    CONSTRAINT email_templates_kind_check CHECK (((kind IS NULL) OR (kind = ANY (ARRAY['guest_invite'::text, 'guest_invite_reminder'::text]))))
);


--
-- Name: email_threads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_threads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    scope_key text NOT NULL,
    sender_email text NOT NULL,
    graph_message_id text NOT NULL,
    graph_conversation_id text,
    subject text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_access_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_access_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    staff_id uuid NOT NULL,
    role_id uuid NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    auto_granted boolean DEFAULT false NOT NULL,
    expires_at timestamp with time zone
);


--
-- Name: event_agenda; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_agenda (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    day integer DEFAULT 1,
    time_slot text,
    title text NOT NULL,
    description text,
    speaker_name text,
    type text DEFAULT 'session'::text,
    track text,
    order_index integer DEFAULT 0,
    active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT event_agenda_type_check CHECK ((type = ANY (ARRAY['keynote'::text, 'panel'::text, 'workshop'::text, 'fireside'::text, 'networking'::text, 'break'::text, 'other'::text])))
);


--
-- Name: event_agenda_deleted_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_agenda_deleted_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    session_id uuid,
    konfhub_session_id text,
    title text,
    deleted_by uuid,
    deleted_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_on_konfhub boolean DEFAULT false NOT NULL,
    ep_session jsonb,
    ep_speakers jsonb,
    konfhub_session jsonb
);


--
-- Name: event_agenda_rooms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_agenda_rooms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    track_id uuid NOT NULL,
    name text NOT NULL,
    order_index integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_agenda_session_speakers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_agenda_session_speakers (
    session_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    order_index integer DEFAULT 0,
    role_tag_id text DEFAULT ''::text NOT NULL
);


--
-- Name: event_agenda_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_agenda_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    track_id uuid,
    title text NOT NULL,
    description text,
    session_type text DEFAULT 'speaker_session'::text,
    content_type text,
    start_timestamp timestamp with time zone,
    end_timestamp timestamp with time zone,
    location text,
    colour text,
    order_index integer DEFAULT 0,
    konfhub_session_id text,
    konfhub_last_synced_updated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    status text DEFAULT 'draft'::text NOT NULL,
    published_at timestamp with time zone,
    capacity integer,
    room_id uuid,
    theme text,
    CONSTRAINT event_agenda_sessions_capacity_check CHECK (((capacity IS NULL) OR (capacity >= 0))),
    CONSTRAINT event_agenda_sessions_session_type_check CHECK ((session_type = ANY (ARRAY['speaker_session'::text, 'lunch_break'::text, 'refreshment_break'::text, 'custom_session'::text, 'workshop'::text, 'networking'::text, 'registration'::text, 'roundtable'::text]))),
    CONSTRAINT event_agenda_sessions_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT event_agenda_sessions_times_check CHECK (((start_timestamp IS NULL) OR (end_timestamp IS NULL) OR (end_timestamp > start_timestamp)))
);


--
-- Name: event_agenda_track_konfhub_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_agenda_track_konfhub_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    track_id uuid NOT NULL,
    konfhub_track_id text NOT NULL,
    track_date date NOT NULL,
    last_seen_title text,
    fetched_at timestamp with time zone DEFAULT now()
);


--
-- Name: event_agenda_tracks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_agenda_tracks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    order_index integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    konfhub_track_title text
);


--
-- Name: event_brand_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_brand_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    asset_type text NOT NULL,
    label text,
    prompt_used text,
    image_url text NOT NULL,
    aspect_ratio text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: event_brand_guidelines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_brand_guidelines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    primary_color text DEFAULT '#0F1923'::text,
    secondary_color text DEFAULT '#00A5A3'::text,
    accent_color text DEFAULT '#C0F43C'::text,
    background_color text DEFAULT '#FFFFFF'::text,
    text_color text DEFAULT '#2D3E50'::text,
    heading_font text DEFAULT 'Inter'::text,
    body_font text DEFAULT 'Inter'::text,
    tone text[] DEFAULT '{}'::text[],
    key_messages text[] DEFAULT '{}'::text[],
    style_keywords text[] DEFAULT '{}'::text[],
    logo_notes text,
    ai_reasoning text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    brand_name text,
    positioning_statement text,
    brand_category text,
    brand_vision text,
    brand_mission text,
    brand_archetypes jsonb DEFAULT '[]'::jsonb,
    logo_primary_url text,
    logo_white_url text,
    logo_dark_url text,
    logo_horizontal_url text,
    logo_favicon_url text,
    logo_min_size_digital text,
    logo_min_size_print text,
    logo_clear_space text,
    logo_donts jsonb DEFAULT '[]'::jsonb,
    logo_cobranding_rules text,
    logo_concept text,
    color_palette jsonb DEFAULT '[]'::jsonb,
    color_usage_rules text,
    color_contrast_min text DEFAULT '4.5:1'::text,
    type_scale jsonb DEFAULT '[]'::jsonb,
    type_rules_dos jsonb DEFAULT '[]'::jsonb,
    type_rules_donts jsonb DEFAULT '[]'::jsonb,
    type_scale_ratio text DEFAULT '1.200'::text,
    pattern_assets jsonb DEFAULT '[]'::jsonb,
    imagery_philosophy jsonb DEFAULT '[]'::jsonb,
    photography_direction jsonb DEFAULT '{}'::jsonb,
    overlay_types jsonb DEFAULT '[]'::jsonb,
    imagery_treatments jsonb DEFAULT '[]'::jsonb,
    icon_system text,
    icon_grid_size text,
    icon_rules text,
    grid_base_px integer DEFAULT 4,
    grid_columns integer DEFAULT 12,
    breakpoints jsonb DEFAULT '[]'::jsonb,
    spacing_tokens jsonb DEFAULT '[]'::jsonb,
    source_pdf_url text,
    build_mode text DEFAULT 'manual'::text,
    extracted_at timestamp with time zone,
    event_standards jsonb
);


--
-- Name: event_briefs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_briefs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    elevator_pitch text,
    value_proposition text,
    target_audience text,
    industry_focus text[],
    geography_focus text[],
    key_themes text[],
    key_messages text[],
    tone_of_voice text[],
    tagline text,
    hashtags text[],
    revenue_target numeric(14,2),
    sponsor_value_prop text,
    delegate_target integer,
    delegate_profile text,
    pricing_notes text,
    competing_events jsonb DEFAULT '[]'::jsonb,
    differentiators text[],
    market_positioning text,
    attendance_target integer,
    nps_target numeric(4,1),
    media_coverage_goals text,
    other_kpis jsonb DEFAULT '[]'::jsonb,
    completion_pct integer DEFAULT 0 NOT NULL,
    last_edited_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_budget_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_budget_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    category_id uuid NOT NULL,
    planned_amount numeric(14,2) DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_budgets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_budgets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    approved_budget numeric(14,2) DEFAULT 0 NOT NULL,
    exchange_rate_to_usd numeric(10,4) DEFAULT 1 NOT NULL,
    notes text,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_budgets_currency_check CHECK ((currency = ANY (ARRAY['USD'::text, 'INR'::text])))
);


--
-- Name: event_checklist; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_checklist (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    status text DEFAULT 'pending'::text,
    assigned_to uuid,
    due_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    workstream text,
    depends_on text,
    priority text DEFAULT 'normal'::text NOT NULL,
    CONSTRAINT event_checklist_priority_check CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'critical'::text])))
);


--
-- Name: event_client_approval_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_client_approval_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_compiled_reference; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_compiled_reference (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    version integer NOT NULL,
    compiled_at timestamp with time zone DEFAULT now() NOT NULL,
    source_doc_ids uuid[] NOT NULL,
    sections jsonb NOT NULL,
    conflicts jsonb DEFAULT '[]'::jsonb NOT NULL
);


--
-- Name: event_deals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_deals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    logged_by uuid,
    deal_type text DEFAULT 'sponsorship'::text NOT NULL,
    company_name text NOT NULL,
    contact_name text,
    description text,
    amount numeric(14,2) NOT NULL,
    deal_currency text DEFAULT 'USD'::text NOT NULL,
    exchange_rate numeric(10,4) DEFAULT 1 NOT NULL,
    converted_amount numeric(14,2) GENERATED ALWAYS AS (round((amount * exchange_rate), 2)) STORED,
    status text DEFAULT 'pending'::text NOT NULL,
    deal_date date,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    inventory_item_id uuid,
    CONSTRAINT event_deals_deal_type_check CHECK ((deal_type = ANY (ARRAY['sponsorship'::text, 'exhibition'::text, 'delegate_package'::text, 'media_partner'::text, 'ticket_sales'::text, 'government_partnership'::text, 'strategic_partner'::text, 'awards'::text, 'workshop'::text, 'addon'::text, 'other'::text]))),
    CONSTRAINT event_deals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'cancelled'::text])))
);


--
-- Name: event_delegates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_delegates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    invited_by uuid,
    full_name text NOT NULL,
    company text,
    job_title text,
    industry text,
    seniority_tier text DEFAULT 'other'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    invite_date date,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_delegates_seniority_tier_check CHECK ((seniority_tier = ANY (ARRAY['c_suite'::text, 'director'::text, 'senior_manager'::text, 'manager'::text, 'other'::text]))),
    CONSTRAINT event_delegates_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'declined'::text, 'attended'::text])))
);


--
-- Name: event_details_field_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_details_field_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    field_key text NOT NULL,
    old_value text,
    new_value text,
    change_source text NOT NULL,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now(),
    CONSTRAINT event_details_field_changes_change_source_check CHECK ((change_source = ANY (ARRAY['manual'::text, 'ai_extraction'::text, 'auto_clean'::text])))
);


--
-- Name: event_expenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    logged_by uuid,
    category_id uuid,
    description text NOT NULL,
    amount numeric(14,2) NOT NULL,
    expense_currency text DEFAULT 'USD'::text NOT NULL,
    exchange_rate numeric(10,4) DEFAULT 1 NOT NULL,
    converted_amount numeric(14,2) GENERATED ALWAYS AS (round((amount * exchange_rate), 2)) STORED,
    expense_date date,
    receipt_ref text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    vendor_name text,
    po_number text,
    invoice_number text,
    payment_status text DEFAULT 'unpaid'::text,
    approval_status text DEFAULT 'pending'::text,
    approved_by uuid,
    approved_at timestamp with time zone,
    CONSTRAINT event_expenses_approval_status_check CHECK ((approval_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT event_expenses_payment_status_check CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'partially_paid'::text, 'paid'::text, 'overdue'::text])))
);


--
-- Name: event_form_schemas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_form_schemas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    form_type text NOT NULL,
    fields jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT event_form_schemas_form_type_check CHECK ((form_type = ANY (ARRAY['speaker'::text, 'sponsor'::text, 'media_partner'::text, 'association_partner'::text])))
);


--
-- Name: event_hubspot_forms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_hubspot_forms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    form_type text NOT NULL,
    hubspot_form_id text NOT NULL,
    hubspot_form_name text,
    cached_fields jsonb,
    fields_synced_at timestamp with time zone,
    field_mapping jsonb DEFAULT '[]'::jsonb NOT NULL,
    connected_by uuid,
    connected_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    public_page_url text,
    hubspot_workflow_id text,
    hubspot_workflow_created_at timestamp with time zone,
    CONSTRAINT event_hubspot_forms_form_type_check CHECK ((form_type = ANY (ARRAY['speaker'::text, 'sponsor'::text, 'media_partner'::text, 'association_partner'::text])))
);


--
-- Name: event_konfhub_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_konfhub_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    tag_id text NOT NULL,
    label text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_konfhub_tag_map; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_konfhub_tag_map (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    kind text NOT NULL,
    label text NOT NULL,
    tag_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_konfhub_tag_map_kind_check CHECK ((kind = ANY (ARRAY['format'::text, 'room'::text, 'stage'::text, 'theme'::text])))
);


--
-- Name: event_media_days; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_media_days (
    event_id uuid NOT NULL,
    day date NOT NULL,
    open_time text NOT NULL,
    close_time text NOT NULL,
    slot_minutes integer DEFAULT 60 NOT NULL,
    CONSTRAINT event_media_days_close_time_check CHECK ((close_time ~ '^[0-2][0-9]:[0-5][0-9]$'::text)),
    CONSTRAINT event_media_days_open_time_check CHECK ((open_time ~ '^[0-2][0-9]:[0-5][0-9]$'::text)),
    CONSTRAINT event_media_days_slot_minutes_check CHECK ((slot_minutes = ANY (ARRAY[30, 60])))
);


--
-- Name: event_messaging_doc_clarifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_messaging_doc_clarifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    doc_id uuid NOT NULL,
    round integer NOT NULL,
    question_key text NOT NULL,
    question_text text NOT NULL,
    context text,
    section_id text,
    options jsonb NOT NULL,
    allows_other boolean DEFAULT true NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    answer_value text,
    answer_note text,
    answered_by uuid,
    answered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_messaging_doc_clarifications_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'answered'::text])))
);


--
-- Name: event_messaging_doc_edits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_messaging_doc_edits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    doc_id uuid NOT NULL,
    section_id text NOT NULL,
    instruction text NOT NULL,
    before_excerpt text,
    after_excerpt text,
    applied_by uuid,
    applied_at timestamp with time zone DEFAULT now(),
    umbrella_id uuid,
    org_scope text,
    CONSTRAINT event_messaging_doc_edits_org_scope_check CHECK ((org_scope = 'trescon'::text)),
    CONSTRAINT event_messaging_doc_edits_owner_check CHECK ((num_nonnulls(event_id, umbrella_id, org_scope) = 1))
);


--
-- Name: event_messaging_docs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_messaging_docs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    version integer DEFAULT 1 NOT NULL,
    title text NOT NULL,
    raw_text text,
    structured_json jsonb,
    source_url text,
    status text DEFAULT 'draft'::text NOT NULL,
    superseded_by uuid,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    role text DEFAULT 'messaging'::text NOT NULL,
    authority_rank integer DEFAULT 1 NOT NULL,
    provenance text NOT NULL,
    clarification_rounds_used integer DEFAULT 0 NOT NULL,
    umbrella_id uuid,
    extraction_status text DEFAULT 'complete'::text NOT NULL,
    extraction_error text,
    org_scope text,
    word_file_url text,
    word_file_name text,
    CONSTRAINT event_messaging_docs_extraction_status_check CHECK ((extraction_status = ANY (ARRAY['processing'::text, 'complete'::text, 'failed'::text]))),
    CONSTRAINT event_messaging_docs_org_scope_check CHECK ((org_scope = 'trescon'::text)),
    CONSTRAINT event_messaging_docs_owner_check CHECK ((num_nonnulls(event_id, umbrella_id, org_scope) = 1)),
    CONSTRAINT event_messaging_docs_provenance_check CHECK ((provenance = ANY (ARRAY['client_approved'::text, 'trescon_authored'::text]))),
    CONSTRAINT event_messaging_docs_role_check CHECK ((role = ANY (ARRAY['style_guide'::text, 'messaging'::text, 'production_pack'::text]))),
    CONSTRAINT event_messaging_docs_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'live'::text, 'superseded'::text])))
);


--
-- Name: event_pr_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_pr_contacts (
    event_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    assigned_by uuid,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_pr_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_pr_settings (
    event_id uuid NOT NULL,
    intro text,
    days_confirmed_at timestamp with time zone,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_properties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_properties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    key text NOT NULL,
    label text NOT NULL,
    type text DEFAULT 'text'::text NOT NULL,
    required boolean DEFAULT false NOT NULL,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    order_index integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_public_figure_approvers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_public_figure_approvers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_public_figure_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_public_figure_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    figure_id uuid,
    action text NOT NULL,
    before jsonb,
    after jsonb,
    reason text,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_public_figure_decisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_public_figure_decisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    review_id uuid NOT NULL,
    figure_id uuid NOT NULL,
    decision text NOT NULL,
    suggested_label text,
    suggested_payload jsonb,
    comment text,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    reviewer_id uuid,
    seen_label text,
    seen_payload jsonb,
    CONSTRAINT event_public_figure_decisions_decision_check CHECK ((decision = ANY (ARRAY['approve'::text, 'reject'::text, 'suggest'::text])))
);


--
-- Name: event_public_figure_reviewers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_public_figure_reviewers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    review_id uuid NOT NULL,
    kind text NOT NULL,
    staff_id uuid,
    name text NOT NULL,
    email text NOT NULL,
    token text,
    notified_at timestamp with time zone,
    last_opened_at timestamp with time zone,
    done_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_public_figure_reviewers_kind_check CHECK ((kind = ANY (ARRAY['staff'::text, 'client'::text])))
);


--
-- Name: event_public_figure_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_public_figure_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    audience text NOT NULL,
    review_token text NOT NULL,
    item_ids uuid[] NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    sent_by uuid,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    reviewer_name text,
    reviewer_email text,
    CONSTRAINT event_public_figure_reviews_audience_check CHECK ((audience = ANY (ARRAY['internal'::text, 'client'::text]))),
    CONSTRAINT event_public_figure_reviews_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);


--
-- Name: event_public_figure_usages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_public_figure_usages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    figure_id uuid NOT NULL,
    version integer NOT NULL,
    consumer_type text NOT NULL,
    consumer_id text,
    mode text NOT NULL,
    used_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_public_figure_usages_mode_check CHECK ((mode = ANY (ARRAY['live'::text, 'sent'::text])))
);


--
-- Name: event_public_figure_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_public_figure_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    figure_id uuid NOT NULL,
    version integer NOT NULL,
    label text NOT NULL,
    payload jsonb NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone DEFAULT now() NOT NULL,
    approval_route text NOT NULL,
    CONSTRAINT event_public_figure_versions_approval_route_check CHECK ((approval_route = ANY (ARRAY['internal'::text, 'client'::text, 'client_suggestion_accepted'::text])))
);


--
-- Name: event_public_figures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_public_figures (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    kind text NOT NULL,
    catalogue_key text,
    category text NOT NULL,
    group_label text,
    label text NOT NULL,
    working_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    approved_payload jsonb,
    approved_label text,
    approved_version integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    source text,
    evidence_file_path text,
    evidence_file_name text,
    basis text DEFAULT 'measured'::text NOT NULL,
    owner_id uuid,
    notes text,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    phase text DEFAULT 'post'::text NOT NULL,
    CONSTRAINT event_public_figures_basis_check CHECK ((basis = ANY (ARRAY['measured'::text, 'estimate'::text]))),
    CONSTRAINT event_public_figures_kind_check CHECK ((kind = ANY (ARRAY['figure'::text, 'breakdown'::text, 'outcome'::text]))),
    CONSTRAINT event_public_figures_phase_check CHECK ((phase = ANY (ARRAY['pre'::text, 'post'::text]))),
    CONSTRAINT event_public_figures_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'in_internal_review'::text, 'pending_client'::text, 'client_suggested'::text, 'client_rejected'::text, 'approved'::text, 'edited_since_approval'::text])))
);


--
-- Name: event_raci_approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_raci_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    checkpoint_id uuid NOT NULL,
    event_id uuid NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now(),
    requested_by uuid,
    reviewed_at timestamp with time zone,
    reviewed_by uuid,
    reviewer_role text,
    review_note text,
    CONSTRAINT event_raci_approvals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: event_raci_checkpoints; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_raci_checkpoints (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    master_id uuid,
    phase integer NOT NULL,
    phase_name text NOT NULL,
    name text NOT NULL,
    timeline_type text NOT NULL,
    cycle_track text,
    cycle_milestone_pct integer,
    cycle_phase_label text,
    responsible_roles text[] DEFAULT '{}'::text[] NOT NULL,
    accountable_roles text[] DEFAULT '{}'::text[] NOT NULL,
    consulted_roles text[] DEFAULT '{}'::text[] NOT NULL,
    informed_roles text[] DEFAULT '{}'::text[] NOT NULL,
    approval_required boolean DEFAULT false NOT NULL,
    approver_roles text[] DEFAULT '{}'::text[] NOT NULL,
    depends_on_names text[] DEFAULT '{}'::text[] NOT NULL,
    due_date date,
    status text DEFAULT 'not_started'::text NOT NULL,
    completion_notes text,
    completed_at timestamp with time zone,
    completed_by uuid,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_raci_checkpoints_status_check CHECK ((status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'complete'::text, 'pending_approval'::text, 'approved'::text, 'rejected'::text, 'overdue'::text])))
);


--
-- Name: event_raci_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_raci_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    total_cycle_days integer NOT NULL,
    cycle_start_date date NOT NULL,
    configured_by uuid,
    configured_at timestamp with time zone DEFAULT now(),
    override_log jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT event_raci_config_total_cycle_days_check CHECK ((total_cycle_days > 0))
);


--
-- Name: event_raci_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_raci_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    checkpoint_id uuid NOT NULL,
    event_id uuid NOT NULL,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now(),
    field_changed text NOT NULL,
    old_value text,
    new_value text,
    triggered_reapproval boolean DEFAULT false
);


--
-- Name: event_raci_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_raci_master (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    phase integer NOT NULL,
    phase_name text NOT NULL,
    name text NOT NULL,
    timeline_type text NOT NULL,
    default_duration_days integer,
    default_pre_event_days integer,
    cycle_track text,
    cycle_milestone_pct integer,
    cycle_phase_label text,
    responsible_roles text[] DEFAULT '{}'::text[] NOT NULL,
    accountable_roles text[] DEFAULT '{}'::text[] NOT NULL,
    consulted_roles text[] DEFAULT '{}'::text[] NOT NULL,
    informed_roles text[] DEFAULT '{}'::text[] NOT NULL,
    approval_required boolean DEFAULT false NOT NULL,
    approver_roles text[] DEFAULT '{}'::text[] NOT NULL,
    depends_on_names text[] DEFAULT '{}'::text[] NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_raci_master_cycle_track_check CHECK ((cycle_track = ANY (ARRAY['speaker_acquisition'::text, 'sponsorship_sales'::text, 'delegate_sales'::text, 'marketing'::text, 'operations'::text, 'partnerships'::text, 'media_partners'::text]))),
    CONSTRAINT event_raci_master_phase_check CHECK (((phase >= 1) AND (phase <= 5))),
    CONSTRAINT event_raci_master_timeline_type_check CHECK ((timeline_type = ANY (ARRAY['fixed_duration'::text, 'fixed_pre_event'::text, 'cycle_dependent'::text])))
);


--
-- Name: event_raci_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_raci_overrides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    checkpoint_id uuid NOT NULL,
    event_id uuid NOT NULL,
    field_overridden text NOT NULL,
    default_value text,
    overridden_value text NOT NULL,
    override_reason text NOT NULL,
    overridden_by uuid,
    overridden_at timestamp with time zone DEFAULT now()
);


--
-- Name: event_rule_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_rule_overrides (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    umbrella_id uuid,
    rule_key text NOT NULL,
    is_disabled boolean DEFAULT true NOT NULL,
    reason text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_rule_overrides_owner_check CHECK ((num_nonnulls(event_id, umbrella_id) = 1)),
    CONSTRAINT event_rule_overrides_reason_check CHECK ((length(btrim(reason)) > 0))
);


--
-- Name: event_screen_link_downloads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_screen_link_downloads (
    link_id uuid NOT NULL,
    session_id uuid NOT NULL,
    version_key text NOT NULL,
    snapshot jsonb,
    downloaded_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_screen_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_screen_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    track_id uuid,
    label text NOT NULL,
    token text NOT NULL,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    baseline_at timestamp with time zone,
    kind text DEFAULT 'stage'::text NOT NULL,
    last_seen_at timestamp with time zone,
    CONSTRAINT event_screen_links_kind_check CHECK ((kind = ANY (ARRAY['stage'::text, 'tables'::text, 'showcall'::text])))
);


--
-- Name: event_screen_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_screen_sessions (
    session_id uuid NOT NULL,
    event_id uuid NOT NULL,
    overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    png_url text,
    fingerprint text,
    layout text,
    width integer,
    height integer,
    low_res text[] DEFAULT '{}'::text[] NOT NULL,
    generated_at timestamp with time zone,
    generated_by text,
    snapshot jsonb,
    stale_fingerprint text,
    stale_changed_at timestamp with time zone,
    redrawing_until timestamp with time zone
);


--
-- Name: event_screen_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_screen_settings (
    event_id uuid NOT NULL,
    font_id uuid,
    background_url text,
    text_color text DEFAULT '#0B1F3A'::text NOT NULL,
    accent_color text DEFAULT '#1D4ED8'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    panel text DEFAULT 'light'::text NOT NULL,
    head_scale numeric DEFAULT 1 NOT NULL,
    dims jsonb DEFAULT '{}'::jsonb NOT NULL,
    card_style text DEFAULT 'separate'::text NOT NULL,
    card_design jsonb DEFAULT '{}'::jsonb NOT NULL,
    type_styles jsonb DEFAULT '{}'::jsonb NOT NULL,
    card_variant_id text,
    use_website_photo boolean DEFAULT false NOT NULL,
    auto_redraw boolean DEFAULT false NOT NULL,
    CONSTRAINT event_screen_settings_card_style_check CHECK ((card_style = ANY (ARRAY['separate'::text, 'card'::text]))),
    CONSTRAINT event_screen_settings_head_scale_check CHECK (((head_scale >= (1)::numeric) AND (head_scale <= 1.8))),
    CONSTRAINT event_screen_settings_panel_check CHECK ((panel = ANY (ARRAY['light'::text, 'dark'::text])))
);


--
-- Name: event_showcall_cues; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_showcall_cues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    track_id uuid,
    day date,
    kind text NOT NULL,
    session_id uuid,
    fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    ack jsonb,
    hidden boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text,
    CONSTRAINT event_showcall_cues_kind_check CHECK ((kind = ANY (ARRAY['session'::text, 'mc'::text, 'custom'::text])))
);


--
-- Name: event_sites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_sites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    live_url text,
    repo_url text,
    preview_url text,
    hosting_provider text,
    cf_account_id text,
    cf_project_name text,
    cf_zone_id text,
    deploy_hook_url text,
    last_deploy_at timestamp with time zone,
    last_deploy_status text,
    build_framework text,
    registrable_domain text,
    launch_scenario text,
    commissioning_state text DEFAULT 'registered'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    guidelines_fallback_event_id uuid,
    CONSTRAINT event_sites_commissioning_state_check CHECK ((commissioning_state = ANY (ARRAY['registered'::text, 'in_progress'::text, 'commissioned'::text, 'archived'::text]))),
    CONSTRAINT event_sites_launch_scenario_check CHECK ((launch_scenario = ANY (ARRAY['new_domain_new_series'::text, 'new_domain_existing_series'::text, 'existing_domain_new_edition'::text])))
);


--
-- Name: event_social_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_social_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    platform text NOT NULL,
    page_name text,
    page_url text,
    page_id text,
    access_token text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT event_social_accounts_platform_check CHECK ((platform = ANY (ARRAY['Facebook'::text, 'Instagram'::text, 'LinkedIn'::text])))
);


--
-- Name: event_speakers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_speakers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    role text,
    company text,
    bio text,
    photo_url text,
    linkedin_url text,
    tier text DEFAULT 'speaker'::text,
    session_title text,
    status text DEFAULT 'approved'::text,
    email text,
    phone text,
    dial_code text,
    country text,
    konfhub_booking_id text,
    order_index integer DEFAULT 0,
    active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    photo_processed_url text,
    company_logo_url text,
    website_card_url text,
    announcement_status text DEFAULT 'pending_review'::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    form_submission_id uuid,
    notes text,
    created_by uuid,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now(),
    company_logo_raw_url text,
    photo_head_box jsonb,
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    public_name text,
    salutation text,
    key_talking_points text,
    pronoun_style text,
    photo_low_resolution boolean DEFAULT false NOT NULL,
    website_photo_crop_warning jsonb,
    photo_cleaning_cycle_done boolean DEFAULT false NOT NULL,
    konfhub_speaker_id text,
    konfhub_synced_at timestamp with time zone,
    konfhub_registration_synced_at timestamp with time zone,
    konfhub_tag_speaker boolean DEFAULT true NOT NULL,
    konfhub_tag_moderator boolean DEFAULT false NOT NULL,
    konfhub_speaker_removed_at timestamp with time zone,
    konfhub_registration_cancel_requested_at timestamp with time zone,
    konfhub_secondary_speaker_id text,
    konfhub_secondary_synced_at timestamp with time zone,
    producer_staff_id uuid,
    reference text,
    confirmation_status text,
    bio_full_url text,
    bio_full_source text,
    is_uae_resident boolean,
    crm_contact_id uuid,
    bio_original text,
    headline_variants jsonb,
    selected_headline_variant_id text,
    bio_full_text text,
    konfhub_primary_role_tag_id text,
    guest_invite_url text,
    guest_invite_code text,
    guest_invite_cap integer,
    guest_invite_used integer,
    guest_invite_usage_checked_at timestamp with time zone,
    guest_invite_sent_at timestamp with time zone,
    guest_invite_sent_count integer DEFAULT 0 NOT NULL,
    guest_invite_reminder_sent_at timestamp with time zone,
    guest_invite_reminder_count integer DEFAULT 0 NOT NULL,
    guest_invite_limit integer,
    guest_invite_ticket_name text,
    guest_invite_opens_at timestamp with time zone,
    guest_invite_expires_at timestamp with time zone,
    guest_invite_code_found boolean,
    guest_invite_proposed_code text,
    guest_invite_provision_error text,
    guest_invite_coupon_id text,
    website_photo_manual boolean DEFAULT false NOT NULL,
    photo_original_url text,
    konfhub_category_id text,
    withdrawal_reason text,
    withdrawal_note text,
    withdrawn_at timestamp with time zone,
    delete_reason text,
    deleted_at timestamp with time zone,
    planned_roles text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT event_speakers_announcement_status_check CHECK ((announcement_status = ANY (ARRAY['pending_review'::text, 'approved'::text, 'assets_missing'::text, 'ready'::text, 'archived'::text]))),
    CONSTRAINT event_speakers_bio_full_source_check CHECK ((bio_full_source = ANY (ARRAY['pdf'::text, 'docx_converted'::text]))),
    CONSTRAINT event_speakers_confirmation_status_check CHECK (((confirmation_status IS NULL) OR (confirmation_status = ANY (ARRAY['New Confirmed'::text, 'Reconfirmed'::text, 'Confirmed'::text, 'On Hold'::text, 'Withdrew'::text, 'No-show'::text, 'Spoke'::text])))),
    CONSTRAINT event_speakers_delete_reason_check CHECK (((delete_reason IS NULL) OR (delete_reason = ANY (ARRAY['test'::text, 'duplicate'::text, 'mistake'::text])))),
    CONSTRAINT event_speakers_guest_invite_cap_check CHECK (((guest_invite_cap IS NULL) OR (guest_invite_cap >= 0))),
    CONSTRAINT event_speakers_pronoun_style_check CHECK ((pronoun_style = ANY (ARRAY['he_him'::text, 'she_her'::text, 'his_excellency'::text, 'her_excellency'::text, 'his_highness'::text, 'her_highness'::text, 'honble'::text]))),
    CONSTRAINT event_speakers_source_check CHECK ((source = ANY (ARRAY['onboarding_form'::text, 'manual'::text]))),
    CONSTRAINT event_speakers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT event_speakers_tier_check CHECK ((tier = ANY (ARRAY['keynote'::text, 'speaker'::text, 'panelist'::text, 'moderator'::text]))),
    CONSTRAINT event_speakers_withdrawal_reason_check CHECK (((withdrawal_reason IS NULL) OR (withdrawal_reason = ANY (ARRAY['schedule_clash'::text, 'company_decision'::text, 'replaced'::text, 'no_response'::text, 'other'::text]))))
);


--
-- Name: COLUMN event_speakers.is_uae_resident; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.event_speakers.is_uae_resident IS 'Manually set by producers (2026-09-08) — null = not yet determined, true/false gates whether National ID is required alongside Passport (mirrors the HubSpot onboarding forms own UAE-resident logic). Non-UAE residents only need Passport; National ID shows Not Applicable on the Status Board for them.';


--
-- Name: event_sponsors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_sponsors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    tier text DEFAULT 'gold'::text,
    logo_url text,
    website_url text,
    konfhub_booking_id text,
    order_index integer DEFAULT 0,
    active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    company_description text,
    partner_type text DEFAULT 'sponsor'::text NOT NULL,
    logo_raw_url text,
    website_tile_url text,
    announcement_status text DEFAULT 'pending_review'::text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    form_submission_id uuid,
    notes text,
    created_by uuid,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now(),
    custom_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    country text,
    crm_company_id uuid,
    CONSTRAINT event_sponsors_announcement_status_check CHECK ((announcement_status = ANY (ARRAY['pending_review'::text, 'approved'::text, 'assets_missing'::text, 'ready'::text, 'archived'::text]))),
    CONSTRAINT event_sponsors_partner_type_check CHECK ((partner_type = ANY (ARRAY['headline_sponsor'::text, 'platinum_sponsor'::text, 'gold_sponsor'::text, 'silver_sponsor'::text, 'bronze_sponsor'::text, 'exhibitor'::text, 'media_partner'::text, 'association_partner'::text, 'ecosystem_partner'::text, 'knowledge_partner'::text, 'official_partner'::text, 'supporting_partner'::text, 'sponsor'::text, 'other'::text]))),
    CONSTRAINT event_sponsors_source_check CHECK ((source = ANY (ARRAY['onboarding_form'::text, 'manual'::text]))),
    CONSTRAINT event_sponsors_tier_check CHECK ((tier = ANY (ARRAY['platinum'::text, 'gold'::text, 'silver'::text, 'bronze'::text, 'media'::text, 'association'::text, 'government'::text, 'startup'::text])))
);


--
-- Name: event_staff; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_staff (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    role text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    hrms_allocation_id uuid,
    project_role_type text,
    assignment_type text,
    event_role text,
    data_source text,
    CONSTRAINT event_staff_event_role_check CHECK ((event_role = ANY (ARRAY['marketing_manager'::text, 'production_lead'::text, 'commercial_director'::text, 'partnerships_lead'::text, 'media_lead'::text, 'operations_lead'::text, 'project_director'::text])))
);


--
-- Name: event_table_screens_live; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_table_screens_live (
    event_id uuid NOT NULL,
    state jsonb DEFAULT '{}'::jsonb NOT NULL,
    seq bigint DEFAULT 0 NOT NULL,
    program jsonb,
    program_seen_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: event_task_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_task_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    department text NOT NULL,
    workstream text NOT NULL,
    title text NOT NULL,
    owner_role text NOT NULL,
    depends_on text,
    priority text DEFAULT 'normal'::text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT event_task_templates_priority_check CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'critical'::text])))
);


--
-- Name: event_team_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_team_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text,
    email text NOT NULL,
    role text DEFAULT 'content'::text,
    invite_token text DEFAULT (gen_random_uuid())::text,
    status text DEFAULT 'pending'::text,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT event_team_members_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'content'::text, 'design'::text]))),
    CONSTRAINT event_team_members_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text])))
);


--
-- Name: event_thumbnail_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_thumbnail_settings (
    event_id uuid NOT NULL,
    card_variant_id text,
    layout_variant_ids jsonb DEFAULT '{}'::jsonb NOT NULL,
    card_text text DEFAULT 'name'::text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    title_card_layout_variant_id text,
    title_card_card_variant_id text,
    lower_third_variant_id text,
    title_card_speaker_settings jsonb,
    title_card_config jsonb,
    lower_third_config jsonb,
    shorts_config jsonb,
    CONSTRAINT event_thumbnail_settings_card_text_check CHECK ((card_text = ANY (ARRAY['name'::text, 'name_company'::text])))
);


--
-- Name: event_travel_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_travel_settings (
    event_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    deadline date,
    det_name text,
    det_email text,
    det_token text,
    det_sent_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    notify_staff_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    owner_staff_id uuid
);


--
-- Name: event_umbrellas; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_umbrellas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    client_name text,
    status text DEFAULT 'planning'::text NOT NULL,
    event_date date,
    end_date date,
    description text,
    type text,
    staff_portal_umbrella_id uuid,
    requires_client_approval boolean,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    actual_start_date date,
    actual_end_date date,
    badge_client_approval boolean DEFAULT false NOT NULL,
    sp_refreshed_at timestamp with time zone,
    CONSTRAINT event_umbrellas_actual_days_order CHECK (((actual_start_date IS NULL) OR (actual_end_date IS NULL) OR (actual_end_date >= actual_start_date)))
);


--
-- Name: event_validation_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_validation_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    rule_key text NOT NULL,
    rule_type text NOT NULL,
    pattern text NOT NULL,
    severity text DEFAULT 'error'::text NOT NULL,
    message text NOT NULL,
    source_clause text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    review_status text DEFAULT 'accepted'::text NOT NULL,
    source_clarification_id uuid,
    umbrella_id uuid,
    org_scope text,
    origin text DEFAULT 'client'::text NOT NULL,
    scope text DEFAULT 'all'::text NOT NULL,
    CONSTRAINT event_validation_rules_org_scope_check CHECK ((org_scope = 'trescon'::text)),
    CONSTRAINT event_validation_rules_origin_check CHECK ((origin = ANY (ARRAY['client'::text, 'trescon'::text]))),
    CONSTRAINT event_validation_rules_owner_check CHECK ((num_nonnulls(event_id, umbrella_id, org_scope) = 1)),
    CONSTRAINT event_validation_rules_review_status_check CHECK ((review_status = ANY (ARRAY['suggested'::text, 'accepted'::text, 'dismissed'::text]))),
    CONSTRAINT event_validation_rules_rule_type_check CHECK ((rule_type = ANY (ARRAY['forbidden_term'::text, 'forbidden_pattern'::text, 'required_format'::text, 'proximity'::text, 'canonical_name'::text]))),
    CONSTRAINT event_validation_rules_scope_check CHECK ((scope = ANY (ARRAY['all'::text, 'social'::text, 'long_form'::text]))),
    CONSTRAINT event_validation_rules_severity_check CHECK ((severity = ANY (ARRAY['error'::text, 'warning'::text])))
);


--
-- Name: event_video_kit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_video_kit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    intro_path text,
    outro_path text,
    music_path text,
    updated_at timestamp with time zone DEFAULT now(),
    updated_by uuid
);


--
-- Name: event_vips; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_vips (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    job_title text,
    company text,
    country text,
    photo_url text,
    photo_head_box jsonb,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    photo_processed_url text,
    photo_low_resolution boolean DEFAULT false NOT NULL,
    photo_cleaning_cycle_done boolean DEFAULT false NOT NULL
);


--
-- Name: event_websites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_websites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    slug text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    template text DEFAULT 'vault'::text NOT NULL,
    hero_headline text,
    hero_subheadline text,
    hero_bg_url text,
    hero_video_url text,
    hero_cta_label text DEFAULT 'Register Now'::text,
    hero_cta_url text,
    about_title text,
    about_body text,
    stat_attendees text,
    stat_speakers text,
    stat_exhibitors text,
    stat_countries text,
    venue_name text,
    venue_city text,
    venue_address text,
    venue_date_display text,
    theme_primary text DEFAULT '#080A0C'::text NOT NULL,
    theme_accent text DEFAULT '#E07B2C'::text NOT NULL,
    theme_teal text DEFAULT '#00B4B0'::text NOT NULL,
    konfhub_event_id text,
    konfhub_api_key text,
    konfhub_speaker_ticket text,
    konfhub_partner_ticket text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    media_kit_url text,
    brand_kit_url text,
    brand_doc_url text,
    logo_primary_url text,
    logo_white_url text,
    logo_dark_url text,
    logo_horizontal_url text,
    brand_font_heading text,
    brand_font_body text,
    brand_color_1 text,
    brand_color_2 text,
    brand_color_3 text,
    brand_color_4 text,
    brand_color_5 text,
    pattern_1_url text,
    pattern_2_url text,
    pattern_3_url text,
    pattern_4_url text,
    pattern_5_url text,
    bg_about_url text,
    bg_sponsors_url text,
    bg_agenda_url text,
    page_settings jsonb DEFAULT '{}'::jsonb,
    page_structure_full jsonb DEFAULT '{}'::jsonb,
    custom_domain text,
    cf_zone_id text,
    draft_structure jsonb,
    published_snapshot jsonb,
    last_published_at timestamp with time zone,
    konfhub_client_id text,
    konfhub_client_secret text,
    konfhub_registration_field_map jsonb DEFAULT '{}'::jsonb NOT NULL,
    konfhub_speaker_tag_id text,
    konfhub_moderator_tag_id text,
    konfhub_speaker_category_id text,
    agenda_source text DEFAULT 'eventpilot_native'::text NOT NULL,
    konfhub_agenda_start_date date,
    konfhub_agenda_end_date date,
    agenda_stage_mode text DEFAULT 'track'::text NOT NULL,
    agenda_push_session_type boolean DEFAULT true NOT NULL,
    konfhub_speaker_categories jsonb,
    CONSTRAINT event_websites_agenda_source_check CHECK ((agenda_source = ANY (ARRAY['konfhub_authoritative'::text, 'eventpilot_native'::text]))),
    CONSTRAINT event_websites_agenda_stage_mode_check CHECK ((agenda_stage_mode = ANY (ARRAY['track'::text, 'tag'::text]))),
    CONSTRAINT event_websites_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'live'::text])))
);


--
-- Name: event_youtube_channel; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.event_youtube_channel (
    event_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    default_privacy text DEFAULT 'private'::text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    default_playlist_id text,
    default_playlist_title text,
    category_id text DEFAULT '28'::text NOT NULL,
    CONSTRAINT event_youtube_channel_default_privacy_check CHECK ((default_privacy = ANY (ARRAY['private'::text, 'unlisted'::text, 'public'::text])))
);


--
-- Name: events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    type text,
    status text DEFAULT 'planning'::text NOT NULL,
    event_date date,
    end_date date,
    venue text,
    city text,
    client_name text,
    description text,
    expected_attendance integer,
    hrms_project_id text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    country text,
    region text,
    business_unit text,
    event_director_id uuid,
    commercial_director_id uuid,
    commercial_status text DEFAULT 'green'::text,
    revenue_target numeric(14,2) DEFAULT 0,
    revenue_target_currency text DEFAULT 'USD'::text,
    cost_budget numeric(14,2) DEFAULT 0,
    bu_head_id uuid,
    operations_lead_id uuid,
    finance_owner_id uuid,
    closure_status text DEFAULT 'open'::text,
    closed_by uuid,
    closed_at timestamp with time zone,
    final_revenue numeric(14,2),
    final_cost numeric(14,2),
    final_profit numeric(14,2),
    final_margin numeric(5,2),
    event_format text,
    website_url text,
    event_hashtag text,
    registration_url text,
    social_linkedin text,
    social_x text,
    social_instagram text,
    social_facebook text,
    social_youtube text,
    venue_map_url text,
    postiz_profile_key text,
    creative_template_config jsonb,
    public_name text,
    public_dates_display text,
    public_venue_display text,
    postiz_default_channel_ids text[],
    client_contact_name text,
    client_contact_job_title text,
    client_contact_email text,
    sensitive_document_retention_days integer DEFAULT 30 NOT NULL,
    staff_portal_umbrella_id uuid,
    priority text,
    staff_portal_series_id uuid,
    requires_client_approval boolean,
    umbrella_id uuid,
    actual_start_date date,
    actual_end_date date,
    enabled_features jsonb DEFAULT '{}'::jsonb NOT NULL,
    sae_copy_mode text DEFAULT 'assembled'::text NOT NULL,
    announcement_line_emojis boolean DEFAULT false NOT NULL,
    announcement_cta_label text,
    announcement_attribution_line text,
    timezone text,
    agenda_day_start time without time zone DEFAULT '08:00:00'::time without time zone NOT NULL,
    agenda_day_end time without time zone DEFAULT '17:00:00'::time without time zone NOT NULL,
    hubspot_event_id text,
    hubspot_event_name text,
    guest_invite_pass_name text DEFAULT 'Conference Pass'::text NOT NULL,
    guest_invite_cap integer DEFAULT 5 NOT NULL,
    guest_invite_deadline date,
    guest_invite_ticket_id integer,
    guest_invite_default_limit integer,
    guest_invite_auto_mode text DEFAULT 'off'::text NOT NULL,
    konfhub_event_slug text,
    sae_setup_approved_at timestamp with time zone,
    sae_setup_approved_by uuid,
    sae_setup_fingerprint text,
    sae_setup_enforce boolean DEFAULT true NOT NULL,
    sae_compile_error text,
    sae_compile_error_at timestamp with time zone,
    badge_client_approval boolean,
    content_phase text DEFAULT 'pre'::text NOT NULL,
    copy_requires_client_approval boolean,
    sp_coordinator_staff_id uuid,
    sp_coordinator_name text,
    public_dates_auto text,
    sp_refreshed_at timestamp with time zone,
    email_owner_staff_id uuid,
    sp_budget numeric(14,2),
    sp_currency text,
    CONSTRAINT events_actual_days_order CHECK (((actual_start_date IS NULL) OR (actual_end_date IS NULL) OR (actual_end_date >= actual_start_date))),
    CONSTRAINT events_closure_status_check CHECK ((closure_status = ANY (ARRAY['open'::text, 'pending_closure'::text, 'closed'::text, 'final_report_generated'::text]))),
    CONSTRAINT events_commercial_status_check CHECK ((commercial_status = ANY (ARRAY['green'::text, 'amber'::text, 'red'::text]))),
    CONSTRAINT events_content_phase_check CHECK ((content_phase = ANY (ARRAY['pre'::text, 'post'::text]))),
    CONSTRAINT events_event_format_check CHECK ((event_format = ANY (ARRAY['physical'::text, 'virtual'::text, 'hybrid'::text]))),
    CONSTRAINT events_guest_invite_auto_mode_check CHECK ((guest_invite_auto_mode = ANY (ARRAY['off'::text, 'review'::text, 'auto'::text]))),
    CONSTRAINT events_guest_invite_cap_check CHECK ((guest_invite_cap >= 0)),
    CONSTRAINT events_sae_copy_mode_check CHECK ((sae_copy_mode = ANY (ARRAY['legacy'::text, 'assembled'::text]))),
    CONSTRAINT events_status_check CHECK ((status = ANY (ARRAY['concept'::text, 'research'::text, 'planning'::text, 'sales'::text, 'delivery'::text, 'completed'::text, 'closed'::text, 'active'::text, 'cancelled'::text, 'on_hold'::text])))
);


--
-- Name: COLUMN events.sp_budget; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.events.sp_budget IS 'Approved total budget from the Staff Portal (synced, read-only here)';


--
-- Name: COLUMN events.sp_currency; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.events.sp_currency IS 'Currency of sp_budget, from the Staff Portal';


--
-- Name: expense_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    parent_id uuid,
    description text
);


--
-- Name: expense_claims; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.expense_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    event_id uuid,
    category text NOT NULL,
    description text NOT NULL,
    amount numeric(14,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    receipt_url text,
    expense_date date DEFAULT CURRENT_DATE NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    rejection_reason text,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT expense_claims_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT expense_claims_category_check CHECK ((category = ANY (ARRAY['travel'::text, 'accommodation'::text, 'meals'::text, 'transport'::text, 'office_supplies'::text, 'software'::text, 'marketing'::text, 'client_entertainment'::text, 'training'::text, 'other'::text]))),
    CONSTRAINT expense_claims_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'paid'::text])))
);


--
-- Name: feature_activity; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feature_activity (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    feature text NOT NULL,
    page text,
    accessed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: finance_cost_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.finance_cost_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    period_month date NOT NULL,
    monthly_cost numeric(14,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    notes text,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: finance_work_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.finance_work_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    staff_id uuid,
    log_date date DEFAULT CURRENT_DATE NOT NULL,
    hours numeric(5,2) NOT NULL,
    description text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT finance_work_logs_hours_check CHECK ((hours > (0)::numeric))
);


--
-- Name: form_schema_defaults; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.form_schema_defaults (
    form_type text NOT NULL,
    fields jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT form_schema_defaults_form_type_check CHECK ((form_type = ANY (ARRAY['speaker'::text, 'sponsor'::text, 'media_partner'::text, 'association_partner'::text])))
);


--
-- Name: fp_approval_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_approval_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    group_code text,
    type_id uuid,
    scope_kind text NOT NULL,
    event_id uuid,
    office_code text,
    approver_staff_id uuid NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fp_approval_rules_check CHECK (((group_code IS NOT NULL) OR (type_id IS NOT NULL))),
    CONSTRAINT fp_approval_rules_check1 CHECK (((scope_kind <> 'event'::text) OR (event_id IS NOT NULL))),
    CONSTRAINT fp_approval_rules_check2 CHECK (((scope_kind <> 'office'::text) OR (office_code IS NOT NULL))),
    CONSTRAINT fp_approval_rules_scope_kind_check CHECK ((scope_kind = ANY (ARRAY['all_events'::text, 'event'::text, 'office'::text, 'corporate'::text, 'all'::text])))
);


--
-- Name: fp_approval_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_approval_steps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    step text NOT NULL,
    expected_id uuid,
    actor_id uuid,
    action text NOT NULL,
    comment text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fp_approval_steps_action_check CHECK ((action = ANY (ARRAY['approve'::text, 'send_back'::text, 'reject'::text, 'hold'::text, 'ask_info'::text, 'skipped'::text, 'auto_moved'::text, 'answered'::text]))),
    CONSTRAINT fp_approval_steps_step_check CHECK ((step = ANY (ARRAY['internal'::text, 'finance'::text, 'board'::text])))
);


--
-- Name: fp_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_audit_log (
    id bigint NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    record_type text NOT NULL,
    record_id text,
    request_id uuid,
    old_values jsonb,
    new_values jsonb,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fp_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.fp_audit_log ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.fp_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: fp_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    author_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fp_commitments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_commitments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid,
    description text NOT NULL,
    agreed_total numeric(14,2) NOT NULL,
    currency text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fp_commitments_agreed_total_check CHECK ((agreed_total > (0)::numeric))
);


--
-- Name: fp_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    kind text NOT NULL,
    file_name text NOT NULL,
    storage_path text NOT NULL,
    mime_type text,
    size_bytes bigint,
    uploaded_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    voided_at timestamp with time zone,
    voided_by uuid,
    CONSTRAINT fp_documents_kind_check CHECK ((kind = ANY (ARRAY['invoice'::text, 'quote'::text, 'po'::text, 'receipt'::text, 'proof_of_payment'::text, 'other'::text])))
);


--
-- Name: fp_email_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_email_log (
    key text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    recipients text[] DEFAULT '{}'::text[] NOT NULL
);


--
-- Name: fp_exchange_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_exchange_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    currency text NOT NULL,
    month date NOT NULL,
    rate_to_usd numeric(18,8) NOT NULL,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fp_exchange_rates_month_check CHECK ((EXTRACT(day FROM month) = (1)::numeric)),
    CONSTRAINT fp_exchange_rates_rate_to_usd_check CHECK ((rate_to_usd > (0)::numeric))
);


--
-- Name: fp_expense_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_expense_groups (
    code text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT fp_expense_groups_kind_check CHECK ((kind = ANY (ARRAY['event'::text, 'overhead'::text])))
);


--
-- Name: fp_expense_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_expense_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    group_code text NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fp_offices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_offices (
    code text NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);


--
-- Name: fp_payment_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_payment_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_date date NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    closed_by uuid,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fp_payment_runs_run_date_check CHECK ((EXTRACT(dow FROM run_date) = (3)::numeric)),
    CONSTRAINT fp_payment_runs_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);


--
-- Name: fp_payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    run_id uuid,
    outside_run boolean DEFAULT false NOT NULL,
    amount_paid numeric(14,2) NOT NULL,
    currency text NOT NULL,
    paid_date date NOT NULL,
    bank_reference text,
    rate_to_usd numeric(18,8) NOT NULL,
    proof_document_id uuid NOT NULL,
    paid_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fp_payments_amount_paid_check CHECK ((amount_paid > (0)::numeric)),
    CONSTRAINT fp_payments_check CHECK ((outside_run OR (run_id IS NOT NULL))),
    CONSTRAINT fp_payments_rate_to_usd_check CHECK ((rate_to_usd > (0)::numeric))
);


--
-- Name: fp_request_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.fp_request_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: fp_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    number bigint DEFAULT nextval('public.fp_request_number_seq'::regclass) NOT NULL,
    kind text NOT NULL,
    requested_by uuid NOT NULL,
    cost_kind text NOT NULL,
    event_id uuid,
    office_code text,
    expense_type_id uuid NOT NULL,
    vendor_id uuid,
    payee_staff_id uuid,
    subscription_id uuid,
    commitment_id uuid,
    description text NOT NULL,
    amount numeric(14,2) NOT NULL,
    currency text NOT NULL,
    due_date date NOT NULL,
    stage text DEFAULT 'planned'::text NOT NULL,
    payment_kind text DEFAULT 'full'::text NOT NULL,
    urgent boolean DEFAULT false NOT NULL,
    urgent_reason text,
    status text DEFAULT 'planned'::text NOT NULL,
    internal_approver_id uuid,
    waiting_on_id uuid,
    waiting_since timestamp with time zone,
    board_approved_by uuid,
    board_approved_at timestamp with time zone,
    cancelled_reason text,
    locked boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    finance_office text,
    restart_internal boolean DEFAULT false NOT NULL,
    CONSTRAINT fp_requests_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT fp_requests_check CHECK (((cost_kind <> 'event'::text) OR (event_id IS NOT NULL))),
    CONSTRAINT fp_requests_check1 CHECK (((cost_kind <> 'office'::text) OR (office_code IS NOT NULL))),
    CONSTRAINT fp_requests_check2 CHECK (((kind <> 'reimbursement'::text) OR (payee_staff_id IS NOT NULL))),
    CONSTRAINT fp_requests_check3 CHECK (((kind <> 'vendor_payment'::text) OR (vendor_id IS NOT NULL))),
    CONSTRAINT fp_requests_check4 CHECK (((NOT urgent) OR (urgent_reason IS NOT NULL))),
    CONSTRAINT fp_requests_cost_kind_check CHECK ((cost_kind = ANY (ARRAY['event'::text, 'office'::text, 'corporate'::text]))),
    CONSTRAINT fp_requests_kind_check CHECK ((kind = ANY (ARRAY['vendor_payment'::text, 'reimbursement'::text, 'subscription_renewal'::text, 'top_up'::text]))),
    CONSTRAINT fp_requests_payment_kind_check CHECK ((payment_kind = ANY (ARRAY['full'::text, 'advance'::text, 'part'::text, 'balance'::text]))),
    CONSTRAINT fp_requests_stage_check CHECK ((stage = ANY (ARRAY['planned'::text, 'invoice_received'::text]))),
    CONSTRAINT fp_requests_status_check CHECK ((status = ANY (ARRAY['planned'::text, 'awaiting_internal'::text, 'awaiting_finance'::text, 'awaiting_board'::text, 'approved'::text, 'in_run'::text, 'paid'::text, 'sent_back'::text, 'on_hold'::text, 'rejected'::text, 'cancelled'::text])))
);


--
-- Name: fp_role_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_role_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    role text NOT NULL,
    office_code text,
    active boolean DEFAULT true NOT NULL,
    granted_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    CONSTRAINT fp_role_assignments_role_check CHECK ((role = ANY (ARRAY['finance_admin'::text, 'finance_reviewer'::text, 'payer'::text, 'finance_viewer'::text, 'board_approver'::text, 'budget_owner'::text])))
);


--
-- Name: fp_run_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_run_items (
    run_id uuid NOT NULL,
    request_id uuid NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fp_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fp_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tool_name text NOT NULL,
    owner_staff_id uuid,
    purpose text,
    billing_cycle text NOT NULL,
    next_renewal_date date,
    amount numeric(14,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    card_last4 text,
    cost_kind text DEFAULT 'corporate'::text NOT NULL,
    event_id uuid,
    office_code text,
    expense_type_id uuid,
    status text DEFAULT 'active'::text NOT NULL,
    cancelled_reason text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fp_subscriptions_amount_check CHECK ((amount >= (0)::numeric)),
    CONSTRAINT fp_subscriptions_billing_cycle_check CHECK ((billing_cycle = ANY (ARRAY['monthly'::text, 'yearly'::text, 'usage'::text]))),
    CONSTRAINT fp_subscriptions_card_last4_check CHECK (((card_last4 IS NULL) OR (card_last4 ~ '^[0-9]{4}$'::text))),
    CONSTRAINT fp_subscriptions_cost_kind_check CHECK ((cost_kind = ANY (ARRAY['event'::text, 'office'::text, 'corporate'::text]))),
    CONSTRAINT fp_subscriptions_status_check CHECK ((status = ANY (ARRAY['active'::text, 'cancelled'::text])))
);


--
-- Name: github_pr_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.github_pr_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pr_number integer NOT NULL,
    pr_url text NOT NULL,
    pr_title text NOT NULL,
    author text NOT NULL,
    base_ref text DEFAULT 'main'::text NOT NULL,
    head_sha text,
    ai_summary text,
    mechanical_summary text NOT NULL,
    areas_touched text[] DEFAULT '{}'::text[] NOT NULL,
    verdict text NOT NULL,
    verdict_reason text,
    files_changed text[] DEFAULT '{}'::text[] NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note text,
    merge_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    agent_instructions text,
    CONSTRAINT github_pr_reviews_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'sent_back'::text]))),
    CONSTRAINT github_pr_reviews_verdict_check CHECK ((verdict = ANY (ARRAY['SAFE'::text, 'REVIEW_CLOSELY'::text])))
);


--
-- Name: global_integration_secrets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.global_integration_secrets (
    id text NOT NULL,
    label text NOT NULL,
    encrypted_value text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid
);


--
-- Name: google_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.google_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    access_token_enc text,
    refresh_token_enc text,
    expires_at timestamp with time zone,
    google_account_email text,
    connected_by text,
    connected_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: guest_invite_sends; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.guest_invite_sends (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    kind text NOT NULL,
    to_email text NOT NULL,
    cc_emails text[] DEFAULT '{}'::text[] NOT NULL,
    subject text,
    status text NOT NULL,
    error text,
    used_at_send integer,
    limit_at_send integer,
    bulk_batch_id uuid,
    sent_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guest_invite_sends_kind_check CHECK ((kind = ANY (ARRAY['guest_invite'::text, 'guest_invite_reminder'::text]))),
    CONSTRAINT guest_invite_sends_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'failed'::text])))
);


--
-- Name: hr_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hr_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    body text,
    due_date date,
    status text DEFAULT 'open'::text NOT NULL,
    metadata jsonb,
    resolved_note text,
    resolved_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hr_alerts_status_check CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'resolved'::text]))),
    CONSTRAINT hr_alerts_type_check CHECK ((type = ANY (ARRAY['probation_ending'::text, 'contract_expiring'::text, 'leave_balance_low'::text, 'certificate_expiring'::text, 'onboarding_overdue'::text, 'offboarding_overdue'::text, 'training_overdue'::text, 'birthday'::text, 'work_anniversary'::text, 'custom'::text])))
);


--
-- Name: hr_cost_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hr_cost_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    period_month date NOT NULL,
    monthly_cost numeric(14,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    notes text,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: hr_work_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hr_work_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    staff_id uuid,
    log_date date DEFAULT CURRENT_DATE NOT NULL,
    hours numeric(5,2) NOT NULL,
    description text NOT NULL,
    work_type text DEFAULT 'event_support'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hr_work_logs_hours_check CHECK ((hours > (0)::numeric)),
    CONSTRAINT hr_work_logs_work_type_check CHECK ((work_type = ANY (ARRAY['event_support'::text, 'recruitment'::text, 'onboarding'::text, 'training'::text, 'admin'::text, 'other'::text])))
);


--
-- Name: hrms_role_access_map; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hrms_role_access_map (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    role_type text NOT NULL,
    access_role_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: hubspot_form_sync_health; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hubspot_form_sync_health (
    hubspot_form_id text NOT NULL,
    event_id uuid NOT NULL,
    form_type text NOT NULL,
    since timestamp with time zone DEFAULT now() NOT NULL,
    checked_at timestamp with time zone,
    check_error text,
    hubspot_count integer DEFAULT 0 NOT NULL,
    eventpilot_count integer DEFAULT 0 NOT NULL,
    gap jsonb DEFAULT '[]'::jsonb NOT NULL,
    dismissed text[] DEFAULT '{}'::text[] NOT NULL,
    workflow_ok boolean,
    workflow_checked_at timestamp with time zone,
    last_alert_at timestamp with time zone,
    last_received_at timestamp with time zone
);


--
-- Name: hubspot_webhook_errors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hubspot_webhook_errors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    hubspot_form_id text,
    stage text NOT NULL,
    message text NOT NULL
);


--
-- Name: intelligence_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.intelligence_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    total_submissions integer DEFAULT 0 NOT NULL,
    trigger_type text DEFAULT 'manual'::text NOT NULL,
    report jsonb NOT NULL,
    CONSTRAINT intelligence_reports_trigger_type_check CHECK ((trigger_type = ANY (ARRAY['manual'::text, 'cron'::text])))
);


--
-- Name: interview_rounds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.interview_rounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    round_number integer DEFAULT 1 NOT NULL,
    round_type text DEFAULT 'screening'::text NOT NULL,
    interviewer_id uuid,
    scheduled_at timestamp with time zone,
    completed_at timestamp with time zone,
    status text DEFAULT 'scheduled'::text NOT NULL,
    rating_communication integer,
    rating_technical integer,
    rating_culture_fit integer,
    rating_problem_solving integer,
    overall_rating integer,
    strengths text,
    concerns text,
    recommendation text,
    feedback_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT interview_rounds_overall_rating_check CHECK (((overall_rating >= 1) AND (overall_rating <= 5))),
    CONSTRAINT interview_rounds_rating_communication_check CHECK (((rating_communication >= 1) AND (rating_communication <= 5))),
    CONSTRAINT interview_rounds_rating_culture_fit_check CHECK (((rating_culture_fit >= 1) AND (rating_culture_fit <= 5))),
    CONSTRAINT interview_rounds_rating_problem_solving_check CHECK (((rating_problem_solving >= 1) AND (rating_problem_solving <= 5))),
    CONSTRAINT interview_rounds_rating_technical_check CHECK (((rating_technical >= 1) AND (rating_technical <= 5)))
);


--
-- Name: job_requisitions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_requisitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title text NOT NULL,
    department text,
    location text,
    employment_type text DEFAULT 'full_time'::text,
    headcount integer DEFAULT 1 NOT NULL,
    description text,
    requirements text,
    salary_min numeric,
    salary_max numeric,
    currency text DEFAULT 'AED'::text,
    status text DEFAULT 'open'::text NOT NULL,
    hiring_manager_id uuid,
    opened_at date DEFAULT CURRENT_DATE NOT NULL,
    closed_at date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: kb_field_registry; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kb_field_registry (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    processor_type text NOT NULL,
    field_name text NOT NULL,
    field_description text NOT NULL,
    field_category text,
    example_value text,
    is_required boolean DEFAULT false,
    added_by uuid,
    triggered_by_document_id uuid,
    added_at timestamp with time zone DEFAULT now(),
    is_active boolean DEFAULT true
);


--
-- Name: kb_gap_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kb_gap_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid,
    processor_type text NOT NULL,
    gaps jsonb NOT NULL,
    resolved boolean DEFAULT false,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: kb_ingest_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kb_ingest_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    status text DEFAULT 'processing'::text NOT NULL,
    result jsonb,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT kb_ingest_jobs_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'done'::text, 'error'::text])))
);


--
-- Name: kb_intel_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kb_intel_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cron_schedule_display text DEFAULT '0 22 * * 0'::text,
    is_enabled boolean DEFAULT true,
    auto_publish_threshold integer DEFAULT 75,
    review_threshold integer DEFAULT 40,
    event_registry_data jsonb,
    event_registry_source text DEFAULT 'tresconglobal'::text,
    event_registry_last_updated timestamp with time zone,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT kb_intel_config_event_registry_source_check CHECK ((event_registry_source = ANY (ARRAY['tresconglobal'::text, 'eventpilot_internal'::text])))
);


--
-- Name: kb_intel_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kb_intel_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_id uuid,
    url text NOT NULL,
    title text,
    published_date text,
    raw_content text,
    gemini_score integer,
    gemini_reasoning text,
    gemini_summary text,
    event_mentioned text,
    article_type text,
    status text DEFAULT 'pending'::text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    document_id uuid,
    run_id uuid,
    discovered_at timestamp with time zone DEFAULT now(),
    CONSTRAINT kb_intel_items_article_type_check CHECK ((article_type = ANY (ARRAY['press_release'::text, 'media_coverage'::text, 'government'::text, 'event_website'::text, 'other'::text]))),
    CONSTRAINT kb_intel_items_gemini_score_check CHECK (((gemini_score >= 0) AND (gemini_score <= 100))),
    CONSTRAINT kb_intel_items_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'auto_published'::text, 'skipped'::text])))
);


--
-- Name: kb_intel_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kb_intel_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    started_at timestamp with time zone DEFAULT now(),
    completed_at timestamp with time zone,
    status text DEFAULT 'running'::text,
    sources_checked integer DEFAULT 0,
    urls_discovered integer DEFAULT 0,
    items_auto_published integer DEFAULT 0,
    items_queued integer DEFAULT 0,
    items_skipped integer DEFAULT 0,
    error_message text,
    triggered_by text DEFAULT 'scheduler'::text,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT kb_intel_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: kb_intel_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kb_intel_sources (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    source_type text NOT NULL,
    category text DEFAULT 'press_media'::text NOT NULL,
    config jsonb NOT NULL,
    crawl_frequency text DEFAULT 'weekly'::text NOT NULL,
    crawl_behaviour text DEFAULT 'article_discovery'::text NOT NULL,
    is_active boolean DEFAULT true,
    last_run_at timestamp with time zone,
    last_found_count integer DEFAULT 0,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT kb_intel_sources_category_check CHECK ((category = ANY (ARRAY['owned_property'::text, 'partner_govt'::text, 'press_media'::text, 'event_registry'::text]))),
    CONSTRAINT kb_intel_sources_crawl_behaviour_check CHECK ((crawl_behaviour = ANY (ARRAY['article_discovery'::text, 'fact_extraction'::text, 'event_extraction'::text]))),
    CONSTRAINT kb_intel_sources_crawl_frequency_check CHECK ((crawl_frequency = ANY (ARRAY['weekly'::text, 'monthly'::text]))),
    CONSTRAINT kb_intel_sources_source_type_check CHECK ((source_type = ANY (ARRAY['search_query'::text, 'direct_url'::text, 'event_registry'::text])))
);


--
-- Name: kb_processor_changelog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kb_processor_changelog (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    processor_type text NOT NULL,
    change_type text NOT NULL,
    field_name text NOT NULL,
    previous_value text,
    new_value text,
    changed_by uuid,
    document_id uuid,
    changed_at timestamp with time zone DEFAULT now(),
    CONSTRAINT kb_processor_changelog_change_type_check CHECK ((change_type = ANY (ARRAY['field_added'::text, 'field_removed'::text, 'field_modified'::text])))
);


--
-- Name: leave_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    code text NOT NULL,
    default_days_per_year integer DEFAULT 0 NOT NULL,
    requires_approval boolean DEFAULT true NOT NULL,
    is_paid boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: login_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.login_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    ip text,
    success boolean DEFAULT false NOT NULL,
    reason text,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    staff_id uuid
);


--
-- Name: market_intel_companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_intel_companies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scan_id uuid,
    event_id uuid,
    company_name text NOT NULL,
    canonical_name text,
    official_domain text,
    company_website text,
    participant_type text,
    tier text,
    sponsorship_category text,
    contact_email text,
    contact_name text,
    contact_title text,
    contact_linkedin text,
    hq_location text,
    hq_country text,
    industry_sector text,
    company_size text,
    typical_sponsorship_patterns text,
    ai_profile jsonb,
    confidence double precision,
    evidence jsonb,
    extraction_method text,
    source_page_url text,
    is_duplicate boolean DEFAULT false,
    duplicate_of uuid,
    created_at timestamp with time zone DEFAULT now(),
    description text,
    company_linkedin_url text,
    modified_at timestamp with time zone DEFAULT now()
);


--
-- Name: market_intel_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_intel_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    label text,
    status text DEFAULT 'pending'::text NOT NULL,
    total_urls integer DEFAULT 0,
    completed_urls integer DEFAULT 0,
    failed_urls integer DEFAULT 0,
    participants_found integer DEFAULT 0,
    speakers_found integer DEFAULT 0,
    credits_gemini_calls integer DEFAULT 0,
    credits_firecrawl_pages integer DEFAULT 0,
    credits_jina_pages integer DEFAULT 0,
    partial_failures jsonb DEFAULT '[]'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    completed_at timestamp with time zone
);


--
-- Name: market_intel_scans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_intel_scans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    source_url text NOT NULL,
    event_name text,
    industry text,
    location text,
    organizer text,
    site_type text,
    rendering_model text,
    commercial_structure text,
    terminology_used text[],
    intelligence_summary text,
    pages_scanned integer DEFAULT 0,
    participants_found integer DEFAULT 0,
    status text DEFAULT 'pending'::text NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now(),
    completed_at timestamp with time zone,
    job_id uuid,
    speakers_found integer DEFAULT 0,
    partial_failures jsonb DEFAULT '[]'::jsonb,
    credits_gemini_calls integer DEFAULT 0,
    credits_firecrawl_pages integer DEFAULT 0,
    credits_jina_pages integer DEFAULT 0,
    is_fresh_rescan boolean DEFAULT false,
    result jsonb,
    failure_reason text
);


--
-- Name: market_intel_speakers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.market_intel_speakers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scan_id uuid,
    job_id uuid,
    event_id uuid,
    speaker_name text NOT NULL,
    job_title text,
    speaker_company text,
    speaker_company_url text,
    linkedin_url text,
    confidence double precision,
    evidence jsonb,
    source_page_url text,
    is_duplicate boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    modified_at timestamp with time zone DEFAULT now()
);


--
-- Name: media_interest_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_interest_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    token text NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    windows jsonb DEFAULT '[]'::jsonb NOT NULL,
    note text,
    pr_note text,
    sent_by uuid,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    last_opened_at timestamp with time zone,
    reminder_count integer DEFAULT 0 NOT NULL,
    last_reminder_at timestamp with time zone,
    CONSTRAINT media_interest_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'interested'::text, 'declined'::text])))
);


--
-- Name: memento_batch_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memento_batch_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    speaker_name text NOT NULL,
    photo_url text,
    source_photo_url text
);


--
-- Name: memento_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memento_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    note text,
    kind text DEFAULT 'shared'::text NOT NULL,
    shared_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pushed'::text NOT NULL,
    pushed_at timestamp with time zone,
    pushed_by uuid,
    variant_id text,
    print_status text,
    print_started_at timestamp with time zone,
    print_done integer DEFAULT 0 NOT NULL,
    print_total integer DEFAULT 0 NOT NULL,
    print_error text,
    print_pdf_key text,
    print_generated_at timestamp with time zone,
    print_pdf_bytes bigint,
    print_sources jsonb,
    CONSTRAINT memento_batches_kind_check CHECK ((kind = ANY (ARRAY['shared'::text, 'legacy'::text]))),
    CONSTRAINT memento_batches_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pushed'::text])))
);


--
-- Name: memento_dispatches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.memento_dispatches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    speakers integer NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    requested_by uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    request_note text,
    vendor_id uuid,
    sent_by uuid,
    sent_at timestamp with time zone,
    first_downloaded_at timestamp with time zone,
    last_downloaded_at timestamp with time zone,
    download_count integer DEFAULT 0 NOT NULL,
    vendor_response_at timestamp with time zone,
    vendor_response_by uuid,
    vendor_note text,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    CONSTRAINT memento_dispatches_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'sent'::text, 'downloaded'::text, 'confirmed'::text, 'issue'::text, 'revoked'::text])))
);


--
-- Name: messaging_doc_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.messaging_doc_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    doc_id uuid,
    event_id uuid,
    umbrella_id uuid,
    org_scope text,
    action text NOT NULL,
    staff_id uuid,
    detail jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: module_access; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.module_access (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    module_key text NOT NULL,
    tier text NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT module_access_tier_check CHECK ((tier = ANY (ARRAY['user'::text, 'admin'::text])))
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    body text,
    course_id uuid,
    read boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    review_id uuid,
    from_staff_id text,
    link text,
    event_id uuid,
    umbrella_id uuid
);


--
-- Name: offices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.offices (
    id text NOT NULL,
    name text NOT NULL,
    city text,
    country text,
    timezone text DEFAULT 'Asia/Dubai'::text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: onboarding_template_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.onboarding_template_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    template_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    owner text DEFAULT 'hr'::text NOT NULL,
    due_day integer DEFAULT 1 NOT NULL,
    is_mandatory boolean DEFAULT true NOT NULL,
    course_id uuid,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT onboarding_template_tasks_owner_check CHECK ((owner = ANY (ARRAY['hr'::text, 'manager'::text, 'it'::text, 'staff'::text, 'finance'::text])))
);


--
-- Name: onboarding_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.onboarding_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    department text,
    job_level text,
    description text,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ops_access_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_access_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    actor_type text NOT NULL,
    actor_id text,
    action text NOT NULL,
    target_type text,
    target_id text,
    meta jsonb,
    ip text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    umbrella_id uuid,
    CONSTRAINT ops_access_audit_actor_type_check CHECK ((actor_type = ANY (ARRAY['staff'::text, 'vendor'::text, 'system'::text])))
);


--
-- Name: ops_document_reminders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_document_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    producer_staff_id uuid,
    sent_by_staff_id uuid,
    sent_from text NOT NULL,
    missing text[] NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ops_event_vendors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_event_vendors (
    event_id uuid,
    vendor_id uuid NOT NULL,
    purpose text DEFAULT 'speaker_license'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    umbrella_id uuid,
    CONSTRAINT ops_event_vendors_one_owner CHECK (((event_id IS NULL) <> (umbrella_id IS NULL)))
);


--
-- Name: ops_license_batch_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_license_batch_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    active boolean DEFAULT true NOT NULL,
    speaker_name text NOT NULL,
    job_title text,
    company text,
    country text,
    is_uae_resident boolean NOT NULL,
    passport_doc_id uuid NOT NULL,
    national_id_doc_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ops_license_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_license_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    vendor_id uuid NOT NULL,
    batch_number integer NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    access_days integer DEFAULT 7 NOT NULL,
    notes text,
    sent_at timestamp with time zone,
    expires_at timestamp with time zone,
    downloaded_at timestamp with time zone,
    completed_at timestamp with time zone,
    completion_type text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    umbrella_id uuid,
    delete_by date,
    download_ack_at timestamp with time zone,
    download_ack_user_id uuid,
    deletion_confirmed_at timestamp with time zone,
    deletion_confirmed_by uuid,
    deletion_confirmed_ip text,
    CONSTRAINT ops_license_batches_access_days_check CHECK (((access_days >= 1) AND (access_days <= 30))),
    CONSTRAINT ops_license_batches_completion_type_check CHECK ((completion_type = ANY (ARRAY['license_uploaded'::text, 'approved'::text]))),
    CONSTRAINT ops_license_batches_one_owner CHECK (((event_id IS NULL) <> (umbrella_id IS NULL))),
    CONSTRAINT ops_license_batches_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'downloaded'::text, 'completed'::text, 'expired'::text, 'cancelled'::text])))
);


--
-- Name: ops_license_file_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_license_file_batches (
    file_id uuid NOT NULL,
    batch_id uuid NOT NULL
);


--
-- Name: ops_license_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_license_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    vendor_id uuid NOT NULL,
    storage_path text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    file_size bigint,
    uploaded_by_type text NOT NULL,
    uploaded_by_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    umbrella_id uuid,
    CONSTRAINT ops_license_files_one_owner CHECK (((event_id IS NULL) <> (umbrella_id IS NULL))),
    CONSTRAINT ops_license_files_uploaded_by_type_check CHECK ((uploaded_by_type = ANY (ARRAY['vendor'::text, 'staff'::text])))
);


--
-- Name: ops_section_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_section_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    umbrella_id uuid,
    section text NOT NULL,
    staff_id uuid NOT NULL,
    assigned_by uuid,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ops_section_assignments_one_owner CHECK (((event_id IS NOT NULL) <> (umbrella_id IS NOT NULL)))
);


--
-- Name: ops_vendor_auth_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_vendor_auth_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text,
    ip text,
    kind text NOT NULL,
    success boolean NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ops_vendor_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_vendor_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    phone text,
    job_title text,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ops_vendor_otps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_vendor_otps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    code_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    used_at timestamp with time zone,
    ip text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: ops_vendor_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_vendor_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    ip text,
    user_agent text
);


--
-- Name: ops_vendor_terms_acceptances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_vendor_terms_acceptances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_user_id uuid NOT NULL,
    terms_version text NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    ip text
);


--
-- Name: ops_vendor_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_vendor_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    purpose text NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ops_vendor_tokens_purpose_check CHECK ((purpose = ANY (ARRAY['invite'::text, 'reset'::text])))
);


--
-- Name: ops_vendor_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_vendor_users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    contact_id uuid,
    name text NOT NULL,
    email text NOT NULL,
    password_hash text,
    status text DEFAULT 'invited'::text NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_login_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ops_vendor_users_status_check CHECK ((status = ANY (ARRAY['invited'::text, 'active'::text, 'disabled'::text])))
);


--
-- Name: ops_vendors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ops_vendors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    category text DEFAULT 'other'::text NOT NULL,
    notes text,
    active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: overhead_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.overhead_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    component text NOT NULL,
    period_month date NOT NULL,
    monthly_cost numeric(14,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    notes text,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: overhead_event_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.overhead_event_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    component text NOT NULL,
    allocation_model text DEFAULT 'fixed_pct'::text NOT NULL,
    allocation_value numeric(10,4) DEFAULT 0 NOT NULL,
    manual_amount numeric(14,2),
    notes text,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT overhead_event_allocations_allocation_model_check CHECK ((allocation_model = ANY (ARRAY['fixed_pct'::text, 'revenue_pct'::text, 'headcount_pct'::text, 'manual'::text])))
);


--
-- Name: performance_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.performance_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    reviewer_id uuid,
    review_period text NOT NULL,
    review_date date,
    overall_rating numeric(3,1),
    kpi_score numeric(5,2),
    strengths text,
    areas_to_improve text,
    goals_next_period text,
    reviewer_comments text,
    staff_comments text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT performance_reviews_overall_rating_check CHECK (((overall_rating >= (1)::numeric) AND (overall_rating <= (5)::numeric))),
    CONSTRAINT performance_reviews_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'submitted'::text, 'acknowledged'::text, 'completed'::text])))
);


--
-- Name: pilot_checklist_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pilot_checklist_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    assigned_to uuid NOT NULL,
    title text NOT NULL,
    description text,
    category text,
    completed boolean DEFAULT false NOT NULL,
    completed_at timestamp with time zone,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: pilot_project_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pilot_project_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    project_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    role text NOT NULL,
    role_label text,
    role_color text
);


--
-- Name: pilot_projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.pilot_projects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    description text,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    tool_href text,
    tool_label text,
    builder_id uuid
);


--
-- Name: platform_api_access_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_api_access_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_id uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    domain text NOT NULL,
    event_id uuid,
    query_summary text,
    result_count integer,
    status_code integer NOT NULL
);


--
-- Name: platform_api_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_api_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    label text NOT NULL,
    token_hash text NOT NULL,
    domains text[] DEFAULT '{}'::text[] NOT NULL,
    event_scope text DEFAULT 'all'::text NOT NULL,
    event_ids uuid[],
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    rate_window_started_at timestamp with time zone,
    rate_window_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT platform_api_tokens_event_scope_check CHECK ((event_scope = ANY (ARRAY['all'::text, 'specific'::text])))
);


--
-- Name: platform_docs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_docs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    category text,
    pilot_use boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    content text,
    order_index integer DEFAULT 0
);


--
-- Name: platform_reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid,
    staff_name text NOT NULL,
    staff_email text NOT NULL,
    tool text NOT NULL,
    review_type text NOT NULL,
    severity text DEFAULT 'medium'::text NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    status text DEFAULT 'new'::text NOT NULL,
    admin_notes text,
    resolved_at timestamp with time zone,
    resolved_by_name text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    screenshot_url text,
    fix_commit_sha text
);


--
-- Name: press_release_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.press_release_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    press_release_id uuid NOT NULL,
    version_number integer NOT NULL,
    headline text,
    dateline text,
    body text NOT NULL,
    boilerplate text,
    research_summary text,
    custom_instruction text,
    generated_by uuid,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: press_releases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.press_releases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    title text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT press_releases_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'in_review'::text, 'approved'::text, 'published'::text])))
);


--
-- Name: review_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.review_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    review_id uuid NOT NULL,
    author_type text NOT NULL,
    author_name text NOT NULL,
    message text,
    is_status_change boolean DEFAULT false NOT NULL,
    new_status text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT review_comments_author_type_check CHECK ((author_type = ANY (ARRAY['admin'::text, 'staff'::text])))
);


--
-- Name: sd_company_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_company_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    domain text,
    name text NOT NULL,
    website text,
    property_values jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    last_enriched_at timestamp with time zone,
    hubspot_id text,
    last_synced_at timestamp with time zone,
    source_tool text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_contact_pipeline; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_contact_pipeline (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contact_id uuid NOT NULL,
    event_id uuid,
    event_name text,
    stage text DEFAULT 'prospect'::text NOT NULL,
    assigned_to uuid,
    next_action_date date,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_contact_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_contact_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    linkedin_url text,
    property_values jsonb DEFAULT '{}'::jsonb NOT NULL,
    company_record_id uuid,
    created_by uuid,
    last_enriched_at timestamp with time zone,
    hubspot_id text,
    last_synced_at timestamp with time zone,
    source_tool text,
    extraction_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_contact_scores; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_contact_scores (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contact_id uuid NOT NULL,
    event_id uuid,
    score integer DEFAULT 0 NOT NULL,
    score_breakdown jsonb DEFAULT '{}'::jsonb NOT NULL,
    scored_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_enrichment_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_enrichment_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    contact_id uuid,
    company_id uuid,
    source_tool text NOT NULL,
    field_key text NOT NULL,
    old_value text,
    new_value text,
    action text DEFAULT 'auto_merge'::text NOT NULL,
    performed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_extractions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_extractions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_name text NOT NULL,
    source_type text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    user_id uuid,
    user_email text,
    credits_used numeric DEFAULT 0 NOT NULL,
    companies_count integer DEFAULT 0 NOT NULL,
    contacts_count integer DEFAULT 0 NOT NULL,
    duplicates_removed integer DEFAULT 0 NOT NULL,
    touched_record_ids jsonb DEFAULT '{"contacts": [], "companies": []}'::jsonb NOT NULL,
    fully_enriched boolean DEFAULT false NOT NULL,
    error_message text,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_icp_searches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_icp_searches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    name text NOT NULL,
    status text DEFAULT 'drafting'::text NOT NULL,
    conversation_transcript jsonb DEFAULT '[]'::jsonb NOT NULL,
    final_icp_json jsonb,
    results_count integer,
    parent_search_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_lookup_limits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_lookup_limits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_level text NOT NULL,
    daily_limit integer DEFAULT 20 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_lookup_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_lookup_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    lookup_date date DEFAULT CURRENT_DATE NOT NULL,
    used_count integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_properties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_properties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    property_key text NOT NULL,
    label text NOT NULL,
    description text,
    field_type text DEFAULT 'single_line_text'::text NOT NULL,
    group_key text DEFAULT 'general'::text NOT NULL,
    entity_type text DEFAULT 'contact'::text NOT NULL,
    predefined_values jsonb DEFAULT '[]'::jsonb NOT NULL,
    used_by_tools jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_system boolean DEFAULT false NOT NULL,
    is_required boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_saved_audiences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_saved_audiences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    description text,
    final_icp_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_run_at timestamp with time zone,
    results_count integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sd_tool_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sd_tool_status (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tool_key text NOT NULL,
    display_name text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    maintenance_message text,
    requires_api_key text,
    credits_per_use numeric DEFAULT 1 NOT NULL,
    disabled_by uuid,
    disabled_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: session_lower_thirds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_lower_thirds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    agenda_session_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    variant_id text,
    fingerprint text,
    still_path text,
    mov_path text,
    preview_path text,
    status text DEFAULT 'draft'::text NOT NULL,
    generated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT session_lower_thirds_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'generating'::text, 'generated'::text])))
);


--
-- Name: session_thumbnail_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_thumbnail_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    agenda_session_id uuid,
    action text NOT NULL,
    before jsonb,
    after jsonb,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: session_thumbnails; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_thumbnails (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    agenda_session_id uuid NOT NULL,
    overrides jsonb DEFAULT '{}'::jsonb NOT NULL,
    fingerprint text,
    image_png_path text,
    image_jpg_path text,
    width integer,
    height integer,
    status text DEFAULT 'draft'::text NOT NULL,
    warnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    generated_by uuid,
    generated_at timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    title_card_png_path text,
    title_card_fingerprint text,
    CONSTRAINT session_thumbnails_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'generated'::text, 'approved'::text])))
);


--
-- Name: session_video_approval_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_approval_recipients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    staff_id uuid,
    name text NOT NULL,
    email text NOT NULL,
    token text NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    comment text,
    actioned_at timestamp with time zone,
    notified_at timestamp with time zone,
    last_opened_at timestamp with time zone,
    CONSTRAINT session_video_approval_recipients_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'approved_with_comments'::text, 'changes_requested'::text])))
);


--
-- Name: session_video_approval_rounds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_approval_rounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_video_id uuid NOT NULL,
    layer text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    fingerprint text NOT NULL,
    message text,
    sent_by uuid,
    sent_by_name text,
    sent_by_email text,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by_name text,
    CONSTRAINT session_video_approval_rounds_layer_check CHECK ((layer = ANY (ARRAY['internal'::text, 'client'::text]))),
    CONSTRAINT session_video_approval_rounds_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'approved_with_comments'::text, 'changes_requested'::text, 'withdrawn'::text])))
);


--
-- Name: session_video_cues; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_cues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_video_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    start_s numeric(10,3) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    created_by uuid
);


--
-- Name: session_video_playlist_map; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_playlist_map (
    event_id uuid NOT NULL,
    group_key text NOT NULL,
    playlist_id text NOT NULL,
    playlist_title text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: session_video_session_playlist; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_session_playlist (
    agenda_session_id uuid NOT NULL,
    event_id uuid NOT NULL,
    playlist_id text NOT NULL,
    playlist_title text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: session_video_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_settings (
    event_id uuid NOT NULL,
    default_reviewer_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    youtube_scan jsonb
);


--
-- Name: session_video_shorts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_shorts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_video_id uuid NOT NULL,
    event_id uuid NOT NULL,
    rank integer DEFAULT 0 NOT NULL,
    title text NOT NULL,
    summary text,
    why text,
    score numeric,
    start_s numeric,
    speaker_id uuid,
    plan jsonb NOT NULL,
    captions jsonb DEFAULT '[]'::jsonb NOT NULL,
    captions_rev integer DEFAULT 1 NOT NULL,
    edited boolean DEFAULT false NOT NULL,
    feedback text,
    status text DEFAULT 'queued'::text NOT NULL,
    error text,
    files jsonb DEFAULT '{}'::jsonb NOT NULL,
    duration_s numeric,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cover_title text,
    cover_keyword text,
    shortlisted boolean DEFAULT false NOT NULL,
    CONSTRAINT session_video_shorts_feedback_check CHECK ((feedback = ANY (ARRAY['like'::text, 'dislike'::text]))),
    CONSTRAINT session_video_shorts_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'rendering'::text, 'ready'::text, 'failed'::text])))
);


--
-- Name: session_video_text; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_text (
    session_video_id uuid NOT NULL,
    titles jsonb DEFAULT '[]'::jsonb NOT NULL,
    selected_title text,
    description_working text,
    description_approved text,
    chapters jsonb DEFAULT '[]'::jsonb NOT NULL,
    tags jsonb DEFAULT '[]'::jsonb NOT NULL,
    findings jsonb DEFAULT '{}'::jsonb NOT NULL,
    footer_item_id uuid,
    footer_version integer,
    model text,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: session_video_transcripts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_transcripts (
    session_video_id uuid NOT NULL,
    segments jsonb DEFAULT '[]'::jsonb NOT NULL,
    voices jsonb DEFAULT '[]'::jsonb NOT NULL,
    model text,
    voices_named_at timestamp with time zone,
    voices_named_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    voice_clips jsonb DEFAULT '{}'::jsonb,
    voice_suggestions jsonb DEFAULT '[]'::jsonb,
    words jsonb,
    words_model text
);


--
-- Name: session_video_youtube_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_video_youtube_links (
    agenda_session_id uuid NOT NULL,
    event_id uuid NOT NULL,
    youtube_video_id text NOT NULL,
    video_title text,
    privacy text,
    published_at timestamp with time zone,
    thumbnail_url text,
    playlist_id text,
    source text NOT NULL,
    score numeric,
    linked_by uuid,
    linked_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT session_video_youtube_links_source_check CHECK ((source = ANY (ARRAY['auto'::text, 'manual'::text])))
);


--
-- Name: session_videos; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session_videos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    agenda_session_id uuid,
    source text DEFAULT 'upload'::text NOT NULL,
    source_ref text,
    content_type text,
    size_bytes bigint,
    original_path text,
    proxy_path text,
    audio_path text,
    duration_s numeric,
    upload_id text,
    status text DEFAULT 'uploading'::text NOT NULL,
    error text,
    match_suggestions jsonb,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    drive_file_id text,
    drive_access_token text,
    bytes_transferred bigint,
    render_path text,
    preview_path text,
    render_status text DEFAULT 'pending'::text,
    render_error text,
    cues_fingerprint text,
    cues_confirmed_fingerprint text,
    cue_candidates jsonb,
    cue_scan_status text,
    cue_scan_error text,
    cue_skipped jsonb DEFAULT '[]'::jsonb NOT NULL,
    preview_share_token text,
    preview_share_expires_at timestamp with time zone,
    youtube_connection_id uuid,
    youtube_video_id text,
    youtube_status text,
    youtube_error text,
    youtube_privacy text,
    youtube_locked_private boolean DEFAULT false NOT NULL,
    youtube_fingerprint text,
    youtube_render_job_id uuid,
    youtube_playlist_id text,
    youtube_uploaded_at timestamp with time zone,
    youtube_published_at timestamp with time zone,
    youtube_publish_at timestamp with time zone,
    internal_exempt_at timestamp with time zone,
    internal_exempt_by uuid,
    internal_exempt_by_name text,
    client_exempt_at timestamp with time zone,
    client_exempt_by uuid,
    client_exempt_by_name text,
    enhance_prep jsonb,
    session_offset_s numeric,
    shorts_status text,
    shorts_error text,
    shorts_internal_exempt_at timestamp with time zone,
    shorts_internal_exempt_by_name text,
    shorts_client_exempt_at timestamp with time zone,
    shorts_client_exempt_by_name text,
    audio_cleanup text,
    audio_cleanup_report jsonb,
    final_share_token text,
    final_share_expires_at timestamp with time zone,
    shorts_draft jsonb,
    CONSTRAINT session_videos_audio_cleanup_check CHECK ((audio_cleanup = ANY (ARRAY['standard'::text, 'studio'::text]))),
    CONSTRAINT session_videos_render_status_check CHECK ((render_status = ANY (ARRAY['pending'::text, 'preview_rendering'::text, 'preview_done'::text, 'rendering'::text, 'done'::text, 'failed'::text]))),
    CONSTRAINT session_videos_source_check CHECK ((source = ANY (ARRAY['upload'::text, 'sharepoint'::text]))),
    CONSTRAINT session_videos_status_check CHECK ((status = ANY (ARRAY['uploading'::text, 'uploaded'::text, 'ingesting'::text, 'ingested'::text, 'transcribing'::text, 'transcribed'::text, 'text_pending'::text, 'ready'::text, 'approved'::text, 'failed'::text])))
);


--
-- Name: short_approval_answers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.short_approval_answers (
    recipient_id uuid NOT NULL,
    short_id uuid NOT NULL,
    decision text NOT NULL,
    comment text,
    answered_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT short_approval_answers_decision_check CHECK ((decision = ANY (ARRAY['approved'::text, 'approved_with_comments'::text, 'changes_requested'::text, 'rejected'::text])))
);


--
-- Name: short_approval_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.short_approval_items (
    round_id uuid NOT NULL,
    short_id uuid NOT NULL,
    fingerprint text NOT NULL,
    outcome text,
    CONSTRAINT short_approval_items_outcome_check CHECK ((outcome = ANY (ARRAY['approved'::text, 'approved_with_comments'::text, 'changes_requested'::text, 'rejected'::text])))
);


--
-- Name: short_approval_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.short_approval_recipients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    staff_id uuid,
    name text NOT NULL,
    email text NOT NULL,
    token text NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    submitted_at timestamp with time zone,
    last_opened_at timestamp with time zone,
    notified_at timestamp with time zone,
    CONSTRAINT short_approval_recipients_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'submitted'::text])))
);


--
-- Name: short_approval_rounds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.short_approval_rounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_video_id uuid NOT NULL,
    layer text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    message text,
    sent_by uuid,
    sent_by_name text,
    sent_by_email text,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by_name text,
    CONSTRAINT short_approval_rounds_layer_check CHECK ((layer = ANY (ARRAY['internal'::text, 'client'::text]))),
    CONSTRAINT short_approval_rounds_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text, 'withdrawn'::text])))
);


--
-- Name: short_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.short_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    short_id uuid NOT NULL,
    kind text NOT NULL,
    format text,
    rev integer,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    error text,
    log jsonb,
    heartbeat_at timestamp with time zone,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    publication_id uuid,
    CONSTRAINT short_jobs_format_check CHECK ((format = ANY (ARRAY['9x16'::text, '16x9'::text]))),
    CONSTRAINT short_jobs_kind_check CHECK ((kind = ANY (ARRAY['render'::text, 'export'::text, 'cover'::text, 'publish'::text]))),
    CONSTRAINT short_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text])))
);


--
-- Name: short_publications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.short_publications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    short_id uuid NOT NULL,
    event_id uuid NOT NULL,
    channel_kind text NOT NULL,
    channel_id text NOT NULL,
    platform text NOT NULL,
    channel_name text,
    format text DEFAULT '9x16'::text NOT NULL,
    caption text DEFAULT ''::text NOT NULL,
    title text,
    status text DEFAULT 'preparing'::text NOT NULL,
    scheduled_for timestamp with time zone,
    captions_rev integer,
    postiz_post_id text,
    youtube_video_id text,
    url text,
    error text,
    created_by_name text,
    last_checked_at timestamp with time zone,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT short_publications_channel_kind_check CHECK ((channel_kind = ANY (ARRAY['postiz'::text, 'youtube'::text]))),
    CONSTRAINT short_publications_status_check CHECK ((status = ANY (ARRAY['preparing'::text, 'queued'::text, 'scheduled'::text, 'published'::text, 'failed'::text, 'cancelled'::text])))
);


--
-- Name: site_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    provider text NOT NULL,
    account_ref text,
    property_ref text,
    stream_ref text,
    credentials jsonb,
    status text DEFAULT 'not_connected'::text,
    last_verified_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now(),
    google_connection_id uuid,
    CONSTRAINT site_connections_status_check CHECK ((status = ANY (ARRAY['not_connected'::text, 'connected_unverified'::text, 'verified'::text, 'error'::text])))
);


--
-- Name: site_directory_listings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_directory_listings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    directory text NOT NULL,
    status text DEFAULT 'not_submitted'::text,
    listing_url text,
    submitted_at timestamp with time zone,
    notes text,
    CONSTRAINT site_directory_listings_status_check CHECK ((status = ANY (ARRAY['not_submitted'::text, 'submitted'::text, 'live'::text, 'rejected'::text])))
);


--
-- Name: site_health_checks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_health_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    check_key text NOT NULL,
    status text NOT NULL,
    detail text,
    checked_at timestamp with time zone DEFAULT now(),
    CONSTRAINT site_health_checks_status_check CHECK ((status = ANY (ARRAY['pass'::text, 'warn'::text, 'fail'::text])))
);


--
-- Name: site_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_templates (
    id text NOT NULL,
    label text NOT NULL,
    event_name text NOT NULL,
    description text NOT NULL,
    preview_url text,
    repo_url text NOT NULL,
    folder_name text NOT NULL,
    tech text[] DEFAULT '{}'::text[],
    pages text[] DEFAULT '{}'::text[],
    style_tags text[] DEFAULT '{}'::text[],
    color_bg text DEFAULT '#0D0F14'::text NOT NULL,
    color_accent text DEFAULT '#00A5A3'::text NOT NULL,
    color_highlight text DEFAULT '#F0B732'::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    live_preview_url text
);


--
-- Name: speaker_additional_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_additional_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    speaker_id uuid NOT NULL,
    first_name text,
    last_name text,
    email text NOT NULL,
    source text DEFAULT 'manual'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT speaker_additional_contacts_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'form'::text])))
);


--
-- Name: speaker_communication_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_communication_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    requested_fields jsonb NOT NULL,
    token text NOT NULL,
    token_expires_at timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    actual_subject text,
    actual_body_html text,
    submitted_data jsonb,
    requested_by uuid,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone,
    reminder_count integer DEFAULT 0 NOT NULL,
    last_reminder_at timestamp with time zone,
    closed_at timestamp with time zone,
    closed_by uuid,
    sensitive_consent_at timestamp with time zone,
    sensitive_consent_version text,
    sensitive_consent_ip text,
    upload_issues jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT speaker_communication_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'submitted'::text, 'closed'::text])))
);


--
-- Name: speaker_email_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_email_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    created_by text,
    body_html text NOT NULL,
    polished boolean DEFAULT false NOT NULL,
    original_html text,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_email_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_email_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    owner text NOT NULL,
    title text DEFAULT ''::text NOT NULL,
    recipient_speaker_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    body_html text DEFAULT ''::text NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_email_sends; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_email_sends (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    event_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    sender_email text,
    sender_name text,
    to_email text NOT NULL,
    cc_emails text[] DEFAULT '{}'::text[] NOT NULL,
    subject text,
    body_html text NOT NULL,
    status text NOT NULL,
    error text,
    sent_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT speaker_email_sends_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'failed'::text])))
);


--
-- Name: speaker_email_threads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_email_threads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    speaker_id uuid NOT NULL,
    event_id uuid NOT NULL,
    sender_email text NOT NULL,
    graph_message_id text NOT NULL,
    graph_conversation_id text,
    subject text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_konfhub_registration_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_konfhub_registration_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    speaker_id uuid NOT NULL,
    status text DEFAULT 'processing'::text NOT NULL,
    result jsonb,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT speaker_konfhub_registration_jobs_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'done'::text, 'error'::text])))
);


--
-- Name: speaker_konfhub_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_konfhub_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    speaker_id uuid NOT NULL,
    tag_id text NOT NULL,
    konfhub_speaker_id text,
    synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_lifecycle_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_lifecycle_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    from_status text,
    to_status text,
    reason text,
    note text,
    source text DEFAULT 'manual'::text NOT NULL,
    changed_by text,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_photo_clean_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_photo_clean_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    speaker_id uuid,
    status text DEFAULT 'processing'::text NOT NULL,
    mode text NOT NULL,
    quality text,
    result jsonb,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    vip_id uuid,
    CONSTRAINT speaker_photo_clean_jobs_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'done'::text, 'error'::text]))),
    CONSTRAINT speaker_photo_clean_jobs_subject_chk CHECK (((speaker_id IS NOT NULL) <> (vip_id IS NOT NULL)))
);


--
-- Name: speaker_proposal_approvers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_proposal_approvers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_proposal_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_proposal_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    source_filename text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    shared_at timestamp with time zone,
    shared_by text,
    shared_by_name text,
    shared_by_email text,
    share_message text,
    researcher_sid text,
    needs_input_notified_at timestamp with time zone,
    needs_input_reminded_at timestamp with time zone,
    needs_input_reminders integer DEFAULT 0 NOT NULL,
    owner_sid text,
    co_owner_sids text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT speaker_proposal_batches_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text])))
);


--
-- Name: speaker_proposal_candidates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_proposal_candidates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    event_id uuid NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    raw jsonb DEFAULT '{}'::jsonb NOT NULL,
    input jsonb DEFAULT '{}'::jsonb NOT NULL,
    track_id uuid,
    status text DEFAULT 'new'::text NOT NULL,
    research jsonb,
    card jsonb DEFAULT '{}'::jsonb NOT NULL,
    review_state text DEFAULT 'pending'::text NOT NULL,
    producer_notes text,
    error text,
    started_at timestamp with time zone,
    researched_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    progress jsonb,
    CONSTRAINT speaker_proposal_candidates_review_state_check CHECK ((review_state = ANY (ARRAY['pending'::text, 'ready'::text, 'excluded'::text]))),
    CONSTRAINT speaker_proposal_candidates_status_check CHECK ((status = ANY (ARRAY['new'::text, 'queued'::text, 'researching'::text, 'researched'::text, 'error'::text])))
);


--
-- Name: speaker_proposal_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_proposal_comments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    candidate_id uuid NOT NULL,
    reviewer_id uuid,
    reviewer_name text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_proposal_decisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_proposal_decisions (
    candidate_id uuid NOT NULL,
    decision text NOT NULL,
    reviewer_id uuid,
    reviewer_name text NOT NULL,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT speaker_proposal_decisions_decision_check CHECK ((decision = ANY (ARRAY['approved'::text, 'rejected'::text])))
);


--
-- Name: speaker_proposal_reviewers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_proposal_reviewers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    token text NOT NULL,
    notified_at timestamp with time zone,
    last_opened_at timestamp with time zone,
    reminder_count integer DEFAULT 0 NOT NULL,
    last_reminder_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_proposal_tracks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_proposal_tracks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    name text NOT NULL,
    day_label text,
    stage text,
    time_label text,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: speaker_sensitive_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_sensitive_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    speaker_id uuid NOT NULL,
    event_id uuid NOT NULL,
    document_type text NOT NULL,
    storage_path text,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    file_size bigint,
    uploaded_by uuid,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    retention_expires_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by text,
    notified_at timestamp with time zone,
    shared_with_vendor_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    CONSTRAINT speaker_sensitive_documents_document_type_check CHECK ((document_type = ANY (ARRAY['passport'::text, 'national_id'::text])))
);


--
-- Name: speaker_travel; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_travel (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    speaker_id uuid NOT NULL,
    token text NOT NULL,
    no_reception boolean DEFAULT false NOT NULL,
    arr_flight text,
    arr_class text,
    arr_date date,
    arr_time text,
    dep_flight text,
    dep_class text,
    dep_date date,
    dep_time text,
    phone text,
    submitted_by text,
    submitted_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    invited_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT speaker_travel_arr_class_check CHECK ((arr_class = ANY (ARRAY['first'::text, 'business'::text, 'economy'::text]))),
    CONSTRAINT speaker_travel_dep_class_check CHECK ((dep_class = ANY (ARRAY['first'::text, 'business'::text, 'economy'::text])))
);


--
-- Name: speaker_travel_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.speaker_travel_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    travel_id uuid NOT NULL,
    by_name text,
    summary text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: staff_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid,
    asset_type text NOT NULL,
    asset_tag text,
    brand_model text,
    serial_number text,
    assigned_at date,
    returned_at date,
    condition text DEFAULT 'good'::text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_assets_asset_type_check CHECK ((asset_type = ANY (ARRAY['laptop'::text, 'phone'::text, 'access_card'::text, 'monitor'::text, 'headset'::text, 'sim_card'::text, 'other'::text]))),
    CONSTRAINT staff_assets_condition_check CHECK ((condition = ANY (ARRAY['new'::text, 'good'::text, 'fair'::text, 'damaged'::text, 'lost'::text])))
);


--
-- Name: staff_attendance; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_attendance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    date date DEFAULT CURRENT_DATE NOT NULL,
    status text DEFAULT 'present'::text NOT NULL,
    clock_in time without time zone,
    clock_out time without time zone,
    work_hours numeric(4,2) GENERATED ALWAYS AS (
CASE
    WHEN ((clock_in IS NOT NULL) AND (clock_out IS NOT NULL)) THEN round((EXTRACT(epoch FROM (clock_out - clock_in)) / 3600.0), 2)
    ELSE NULL::numeric
END) STORED,
    location text DEFAULT 'office'::text,
    late_arrival boolean DEFAULT false NOT NULL,
    early_leave boolean DEFAULT false NOT NULL,
    notes text,
    logged_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_attendance_location_check CHECK ((location = ANY (ARRAY['office'::text, 'wfh'::text, 'client_site'::text, 'travel'::text]))),
    CONSTRAINT staff_attendance_status_check CHECK ((status = ANY (ARRAY['present'::text, 'absent'::text, 'half_day'::text, 'wfh'::text, 'on_leave'::text, 'holiday'::text, 'weekend'::text])))
);


--
-- Name: staff_contracts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_contracts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    contract_type text DEFAULT 'full_time'::text NOT NULL,
    employment_status text DEFAULT 'active'::text NOT NULL,
    grade_id uuid,
    start_date date NOT NULL,
    contract_end_date date,
    probation_end date,
    notice_period_days integer DEFAULT 30,
    cost_centre text,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_contracts_contract_type_check CHECK ((contract_type = ANY (ARRAY['full_time'::text, 'part_time'::text, 'contract'::text, 'internship'::text, 'probation'::text]))),
    CONSTRAINT staff_contracts_employment_status_check CHECK ((employment_status = ANY (ARRAY['active'::text, 'probation'::text, 'notice_period'::text, 'resigned'::text, 'terminated'::text, 'on_leave'::text])))
);


--
-- Name: staff_employment_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_employment_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    changed_by uuid,
    change_type text NOT NULL,
    previous_value jsonb,
    new_value jsonb DEFAULT '{}'::jsonb NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_employment_history_change_type_check CHECK ((change_type = ANY (ARRAY['hire'::text, 'promotion'::text, 'transfer'::text, 'department_change'::text, 'manager_change'::text, 'grade_change'::text, 'status_change'::text, 'offboarding'::text])))
);


--
-- Name: staff_hr_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_hr_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    doc_type text NOT NULL,
    title text NOT NULL,
    file_url text,
    file_name text,
    issued_date date,
    expiry_date date,
    uploaded_by uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_hr_documents_doc_type_check CHECK ((doc_type = ANY (ARRAY['offer_letter'::text, 'contract'::text, 'nda'::text, 'id_copy'::text, 'passport'::text, 'visa'::text, 'emirates_id'::text, 'educational_certificate'::text, 'experience_letter'::text, 'salary_slip'::text, 'other'::text])))
);


--
-- Name: staff_leave_balances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_leave_balances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    leave_type_id uuid NOT NULL,
    year integer DEFAULT (EXTRACT(year FROM now()))::integer NOT NULL,
    entitled_days numeric(5,1) DEFAULT 0 NOT NULL,
    used_days numeric(5,1) DEFAULT 0 NOT NULL,
    pending_days numeric(5,1) DEFAULT 0 NOT NULL,
    carried_over numeric(5,1) DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    hrms_balance_id uuid,
    opening_used_days numeric(5,1),
    remaining_days numeric(5,1),
    expires_on date,
    sick_paid_used_days numeric(5,1),
    sick_half_used_days numeric(5,1),
    sick_unpaid_used_days numeric(5,1)
);


--
-- Name: staff_leave_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_leave_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    leave_type_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    total_days numeric(5,1) NOT NULL,
    reason text,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_leave_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text])))
);


--
-- Name: staff_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    office_id text,
    department text,
    role text,
    job_level text DEFAULT 'staff'::text NOT NULL,
    manager_id uuid,
    team text,
    password_hash text,
    access_enabled boolean DEFAULT false NOT NULL,
    must_change_password boolean DEFAULT false NOT NULL,
    reset_token text,
    reset_token_expires timestamp with time zone,
    toolkit_access boolean DEFAULT false NOT NULL,
    profile_complete boolean DEFAULT false NOT NULL,
    joined_at timestamp with time zone DEFAULT now(),
    is_active boolean DEFAULT true NOT NULL,
    phone text,
    address text,
    emergency_contact_name text,
    emergency_contact_phone text,
    work_mode text,
    company text,
    business_unit text,
    employee_code text,
    skills text[],
    gender text,
    date_of_birth date,
    salutation text,
    blood_group text,
    is_management_overhead boolean DEFAULT false,
    data_source text,
    last_synced_at timestamp with time zone,
    ai_readiness_score numeric(5,2),
    tairs_completed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    timezone_override text,
    timesheet_exempted boolean DEFAULT false NOT NULL,
    attendance_exempted boolean DEFAULT false NOT NULL,
    tool_grants jsonb DEFAULT '{}'::jsonb,
    access_roles text[] DEFAULT ARRAY['standard'::text] NOT NULL,
    last_login_at timestamp with time zone,
    account_type text DEFAULT 'internal'::text NOT NULL,
    vendor_label text,
    employment_stint integer,
    avatar_url text,
    notes text,
    previous_hire_date date,
    rehired_at timestamp with time zone,
    timesheet_self_entry boolean,
    CONSTRAINT staff_members_account_type_check CHECK ((account_type = ANY (ARRAY['internal'::text, 'vendor'::text]))),
    CONSTRAINT staff_members_job_level_check CHECK ((job_level = ANY (ARRAY['staff'::text, 'team_lead'::text, 'dept_head'::text, 'office_head'::text, 'super_admin'::text])))
);


--
-- Name: staff_offboarding; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_offboarding (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    reason text DEFAULT 'resignation'::text NOT NULL,
    last_working_day date NOT NULL,
    status text DEFAULT 'in_progress'::text NOT NULL,
    exit_interview boolean DEFAULT false NOT NULL,
    knowledge_transfer_done boolean DEFAULT false NOT NULL,
    access_revoked boolean DEFAULT false NOT NULL,
    final_settlement text DEFAULT 'pending'::text NOT NULL,
    notes text,
    initiated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_offboarding_final_settlement_check CHECK ((final_settlement = ANY (ARRAY['pending'::text, 'processed'::text, 'completed'::text]))),
    CONSTRAINT staff_offboarding_reason_check CHECK ((reason = ANY (ARRAY['resignation'::text, 'termination'::text, 'contract_end'::text, 'retirement'::text, 'other'::text]))),
    CONSTRAINT staff_offboarding_status_check CHECK ((status = ANY (ARRAY['in_progress'::text, 'completed'::text])))
);


--
-- Name: staff_offboarding_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_offboarding_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offboarding_id uuid NOT NULL,
    title text NOT NULL,
    owner text DEFAULT 'hr'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    completed_at timestamp with time zone,
    completed_by uuid,
    notes text,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT staff_offboarding_tasks_owner_check CHECK ((owner = ANY (ARRAY['hr'::text, 'manager'::text, 'it'::text, 'finance'::text, 'staff'::text]))),
    CONSTRAINT staff_offboarding_tasks_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'completed'::text, 'skipped'::text])))
);


--
-- Name: staff_onboarding; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_onboarding (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    template_id uuid,
    started_at date DEFAULT CURRENT_DATE NOT NULL,
    target_end date,
    status text DEFAULT 'in_progress'::text NOT NULL,
    completed_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_onboarding_status_check CHECK ((status = ANY (ARRAY['in_progress'::text, 'completed'::text, 'stalled'::text])))
);


--
-- Name: staff_onboarding_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_onboarding_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    onboarding_id uuid NOT NULL,
    template_task_id uuid,
    title text NOT NULL,
    description text,
    owner text DEFAULT 'hr'::text NOT NULL,
    due_date date,
    status text DEFAULT 'pending'::text NOT NULL,
    completed_at timestamp with time zone,
    completed_by uuid,
    notes text,
    course_id uuid,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT staff_onboarding_tasks_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'in_progress'::text, 'completed'::text, 'skipped'::text])))
);


--
-- Name: staff_task_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_task_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    responses jsonb DEFAULT '{}'::jsonb,
    submitted_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: staff_timesheets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_timesheets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    date date DEFAULT CURRENT_DATE NOT NULL,
    hours numeric(4,2) NOT NULL,
    event_id uuid,
    task_type text DEFAULT 'project_work'::text NOT NULL,
    description text NOT NULL,
    approved boolean DEFAULT false NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    hrms_entry_id uuid,
    status text,
    notes text,
    source text,
    stint integer,
    submitted_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revoke_reason text,
    CONSTRAINT staff_timesheets_hours_check CHECK (((hours > (0)::numeric) AND (hours <= (24)::numeric))),
    CONSTRAINT staff_timesheets_task_type_check CHECK ((task_type = ANY (ARRAY['project_work'::text, 'event_execution'::text, 'business_development'::text, 'internal_meeting'::text, 'training'::text, 'admin'::text, 'other'::text])))
);


--
-- Name: stakeholder_announcement_sends; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stakeholder_announcement_sends (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    announcement_id uuid NOT NULL,
    template_id uuid,
    recipient_name text NOT NULL,
    recipient_email text NOT NULL,
    cc_emails text[],
    actual_subject text,
    actual_body_html text,
    status text DEFAULT 'draft'::text NOT NULL,
    send_error text,
    sent_by uuid,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT stakeholder_announcement_sends_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'failed'::text])))
);


--
-- Name: stakeholder_announcements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stakeholder_announcements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    stakeholder_type text NOT NULL,
    speaker_id uuid,
    partner_id uuid,
    post_copy text,
    creative_url text,
    status text DEFAULT 'draft'::text NOT NULL,
    scheduled_for timestamp with time zone,
    platforms text[],
    published_at timestamp with time zone,
    publish_results jsonb,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    creative_variant_id text,
    postiz_channel_ids text[],
    announcement_kind text DEFAULT 'org_promo'::text NOT NULL,
    internal_approval_bypassed_by uuid,
    internal_approval_bypassed_at timestamp with time zone,
    external_approval_bypassed_by uuid,
    external_approval_bypassed_at timestamp with time zone,
    post_copy_x text,
    tagging_confirmed_at timestamp with time zone,
    tagging_confirmed_by uuid,
    internal_notified_at timestamp with time zone,
    internal_notified_by uuid,
    internal_notification_reminder_count integer DEFAULT 0 NOT NULL,
    internal_notification_last_sent_at timestamp with time zone,
    external_notified_at timestamp with time zone,
    external_notified_by uuid,
    external_notification_reminder_count integer DEFAULT 0 NOT NULL,
    external_notification_last_sent_at timestamp with time zone,
    external_notification_recipient_name text,
    external_notification_recipient_email text,
    external_notification_cc_emails text[],
    scheduled_by uuid,
    client_approval_bypassed_by uuid,
    client_approval_bypassed_at timestamp with time zone,
    validation_findings jsonb,
    validation_attempts smallint,
    CONSTRAINT stakeholder_announcements_announcement_kind_check CHECK ((announcement_kind = ANY (ARRAY['org_promo'::text, 'self_promo'::text]))),
    CONSTRAINT stakeholder_announcements_stakeholder_type_check CHECK ((stakeholder_type = ANY (ARRAY['speaker'::text, 'partner'::text]))),
    CONSTRAINT stakeholder_announcements_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending_approval'::text, 'approved'::text, 'approved_with_comments'::text, 'changes_requested'::text, 'scheduled'::text, 'published'::text, 'failed'::text])))
);


--
-- Name: stakeholder_form_submissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stakeholder_form_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    form_type text NOT NULL,
    submitted_data jsonb NOT NULL,
    file_urls jsonb,
    status text DEFAULT 'new'::text NOT NULL,
    processed_into uuid,
    submitted_at timestamp with time zone DEFAULT now(),
    invite_id uuid,
    source text DEFAULT 'native_form'::text NOT NULL,
    hubspot_submission_key text,
    CONSTRAINT stakeholder_form_submissions_form_type_check CHECK ((form_type = ANY (ARRAY['speaker'::text, 'sponsor'::text, 'media_partner'::text, 'association_partner'::text]))),
    CONSTRAINT stakeholder_form_submissions_source_check CHECK ((source = ANY (ARRAY['native_form'::text, 'hubspot'::text]))),
    CONSTRAINT stakeholder_form_submissions_status_check CHECK ((status = ANY (ARRAY['new'::text, 'processed'::text, 'rejected'::text])))
);


--
-- Name: stakeholder_invites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stakeholder_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    form_type text NOT NULL,
    template_id uuid NOT NULL,
    recipient_name text NOT NULL,
    recipient_email text NOT NULL,
    invite_token text NOT NULL,
    status text DEFAULT 'sent'::text NOT NULL,
    actual_subject text NOT NULL,
    actual_body_html text NOT NULL,
    send_error text,
    submission_id uuid,
    sent_by uuid NOT NULL,
    sent_at timestamp with time zone,
    submitted_at timestamp with time zone,
    reminder_count integer DEFAULT 0 NOT NULL,
    last_reminder_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT stakeholder_invites_form_type_check CHECK ((form_type = ANY (ARRAY['speaker'::text, 'sponsor'::text, 'media_partner'::text, 'association_partner'::text]))),
    CONSTRAINT stakeholder_invites_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'submitted'::text])))
);


--
-- Name: style_note_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.style_note_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    note_id uuid,
    owner text NOT NULL,
    action text NOT NULL,
    before jsonb,
    after jsonb,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT style_note_changes_action_check CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'disable'::text, 'enable'::text])))
);


--
-- Name: style_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.style_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    umbrella_id uuid,
    org_scope text,
    note text NOT NULL,
    category text,
    origin text DEFAULT 'trescon'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT style_notes_note_check CHECK ((length(btrim(note)) > 0)),
    CONSTRAINT style_notes_org_scope_check CHECK ((org_scope = 'trescon'::text)),
    CONSTRAINT style_notes_origin_check CHECK ((origin = ANY (ARRAY['client'::text, 'trescon'::text]))),
    CONSTRAINT style_notes_owner_check CHECK ((num_nonnulls(event_id, umbrella_id, org_scope) = 1))
);


--
-- Name: task_manager_task_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_manager_task_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    label text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: task_manager_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_manager_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    description text NOT NULL,
    assigned_by uuid NOT NULL,
    assigned_to uuid NOT NULL,
    assigned_date date DEFAULT CURRENT_DATE NOT NULL,
    deadline date,
    status text DEFAULT 'Not-Started'::text NOT NULL,
    priority text DEFAULT 'Medium'::text NOT NULL,
    remarks text,
    tracked_seconds integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    event_id uuid,
    assigned_contact_id uuid,
    task_type_id uuid,
    assigned_to_changed_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT task_manager_tasks_priority_check CHECK ((priority = ANY (ARRAY['High'::text, 'Medium'::text, 'Low'::text]))),
    CONSTRAINT task_manager_tasks_status_check CHECK ((status = ANY (ARRAY['Not-Started'::text, 'In-Progress'::text, 'Completed'::text])))
);


--
-- Name: task_manager_time_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.task_manager_time_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    task_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    category text,
    log_date date DEFAULT CURRENT_DATE NOT NULL,
    start_time timestamp with time zone DEFAULT now() NOT NULL,
    end_time timestamp with time zone,
    duration_seconds integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    description text,
    manual_entry boolean DEFAULT false NOT NULL
);


--
-- Name: template_placeholder_defaults; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.template_placeholder_defaults (
    stakeholder_type text NOT NULL,
    name text,
    job_title text,
    company_name text,
    country text,
    photo_url text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now(),
    photo_head_box jsonb,
    headline_lead text,
    headline_emphasis text,
    headline_trail text,
    headline_full text,
    CONSTRAINT template_placeholder_defaults_stakeholder_type_check CHECK ((stakeholder_type = ANY (ARRAY['speaker'::text, 'partner'::text])))
);


--
-- Name: training_certificates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.training_certificates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    staff_id uuid NOT NULL,
    course_id uuid NOT NULL,
    issued_at date DEFAULT CURRENT_DATE NOT NULL,
    expires_at date,
    certificate_no text DEFAULT ((('TRES-'::text || to_char(now(), 'YYYYMM'::text)) || '-'::text) || upper("substring"((gen_random_uuid())::text, 1, 8))) NOT NULL,
    notes text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: umbrella_access_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.umbrella_access_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    umbrella_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    role_id uuid NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone
);


--
-- Name: validation_rule_changes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.validation_rule_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid,
    rule_key text NOT NULL,
    owner text NOT NULL,
    action text NOT NULL,
    before jsonb,
    after jsonb,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT validation_rule_changes_action_check CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'disable'::text, 'enable'::text, 'delete'::text])))
);


--
-- Name: vendor_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vendor_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_staff_id uuid NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid
);


--
-- Name: vendor_payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.vendor_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid,
    vendor_name text NOT NULL,
    description text NOT NULL,
    invoice_number text,
    amount numeric(14,2) NOT NULL,
    currency text DEFAULT 'USD'::text NOT NULL,
    category text DEFAULT 'other'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    due_date date,
    paid_date date,
    approved_by uuid,
    approved_at timestamp with time zone,
    payment_ref text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendor_payments_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT vendor_payments_category_check CHECK ((category = ANY (ARRAY['venue'::text, 'catering'::text, 'av_production'::text, 'printing'::text, 'marketing'::text, 'travel_logistics'::text, 'technology'::text, 'staffing'::text, 'government_fees'::text, 'other'::text]))),
    CONSTRAINT vendor_payments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'paid'::text, 'overdue'::text, 'cancelled'::text])))
);


--
-- Name: video_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.video_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_video_id uuid NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    error text,
    started_at timestamp with time zone,
    finished_at timestamp with time zone,
    log jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    heartbeat_at timestamp with time zone,
    requeues integer DEFAULT 0 NOT NULL,
    CONSTRAINT video_jobs_kind_check CHECK ((kind = ANY (ARRAY['drive_import'::text, 'ingest'::text, 'transcribe'::text, 'identify'::text, 'text_pack'::text, 'render_preview'::text, 'render'::text, 'cue_scan'::text, 'youtube_upload'::text, 'enhance_prep'::text, 'shorts_plan'::text, 'audio_prep'::text]))),
    CONSTRAINT video_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text])))
);


--
-- Name: website_admin_approvers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.website_admin_approvers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    added_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: website_admin_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.website_admin_audit (
    id bigint NOT NULL,
    event_id uuid,
    actor_id uuid,
    actor_name text,
    action text NOT NULL,
    target_type text,
    target_id text,
    before jsonb,
    after jsonb,
    note text,
    ip text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: website_admin_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.website_admin_audit ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.website_admin_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: website_admin_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.website_admin_recipients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    staff_id uuid NOT NULL,
    added_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: website_content_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.website_content_state (
    event_id uuid NOT NULL,
    path text NOT NULL,
    content_hash text NOT NULL,
    findings jsonb DEFAULT '[]'::jsonb NOT NULL,
    checked_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: website_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.website_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_id uuid NOT NULL,
    kind text NOT NULL,
    snapshot jsonb NOT NULL,
    note text,
    status text DEFAULT 'published'::text NOT NULL,
    created_by uuid,
    approved_by uuid,
    restored_from uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT website_versions_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending'::text, 'published'::text, 'superseded'::text, 'rejected'::text])))
);


--
-- Name: weekly_leaderboard_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.weekly_leaderboard_snapshots (
    week_start date NOT NULL,
    staff_id uuid NOT NULL,
    rank integer NOT NULL,
    score integer DEFAULT 0 NOT NULL,
    completions_count integer DEFAULT 0 NOT NULL,
    attempts_count integer DEFAULT 0 NOT NULL,
    best_test_score integer,
    is_new_completer boolean DEFAULT false,
    streak_weeks integer DEFAULT 0,
    generated_at timestamp with time zone DEFAULT now()
);


--
-- Name: youtube_connections; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.youtube_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel_id text NOT NULL,
    channel_title text NOT NULL,
    channel_handle text,
    channel_thumbnail_url text,
    google_email text,
    encrypted_refresh_token text NOT NULL,
    scopes text,
    status text DEFAULT 'active'::text NOT NULL,
    connected_by uuid,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT youtube_connections_status_check CHECK ((status = ANY (ARRAY['active'::text, 'needs_reconnect'::text])))
);


--
-- Name: access_requests access_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_pkey PRIMARY KEY (id);


--
-- Name: access_role_permissions access_role_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_role_permissions
    ADD CONSTRAINT access_role_permissions_pkey PRIMARY KEY (id);


--
-- Name: access_role_permissions access_role_permissions_role_id_permission_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_role_permissions
    ADD CONSTRAINT access_role_permissions_role_id_permission_key_key UNIQUE (role_id, permission_key);


--
-- Name: access_roles_catalog access_roles_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_roles_catalog
    ADD CONSTRAINT access_roles_catalog_pkey PRIMARY KEY (id);


--
-- Name: active_drafts active_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.active_drafts
    ADD CONSTRAINT active_drafts_pkey PRIMARY KEY (id);


--
-- Name: active_drafts active_drafts_user_id_tool_key_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.active_drafts
    ADD CONSTRAINT active_drafts_user_id_tool_key_event_id_key UNIQUE (user_id, tool_key, event_id);


--
-- Name: active_sessions active_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.active_sessions
    ADD CONSTRAINT active_sessions_pkey PRIMARY KEY (id);


--
-- Name: alert_recipients alert_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_recipients
    ADD CONSTRAINT alert_recipients_pkey PRIMARY KEY (alert_type, staff_id);


--
-- Name: announcement_approvals announcement_approvals_approval_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_approvals
    ADD CONSTRAINT announcement_approvals_approval_token_key UNIQUE (approval_token);


--
-- Name: announcement_approvals announcement_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_approvals
    ADD CONSTRAINT announcement_approvals_pkey PRIMARY KEY (id);


--
-- Name: announcement_client_approval_cc announcement_client_approval_cc_approval_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_client_approval_cc
    ADD CONSTRAINT announcement_client_approval_cc_approval_token_key UNIQUE (approval_token);


--
-- Name: announcement_client_approval_cc announcement_client_approval_cc_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_client_approval_cc
    ADD CONSTRAINT announcement_client_approval_cc_pkey PRIMARY KEY (id);


--
-- Name: announcement_external_approval_cc announcement_external_approval_cc_approval_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_external_approval_cc
    ADD CONSTRAINT announcement_external_approval_cc_approval_token_key UNIQUE (approval_token);


--
-- Name: announcement_external_approval_cc announcement_external_approval_cc_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_external_approval_cc
    ADD CONSTRAINT announcement_external_approval_cc_pkey PRIMARY KEY (id);


--
-- Name: assistant_usage assistant_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assistant_usage
    ADD CONSTRAINT assistant_usage_pkey PRIMARY KEY (staff_id, usage_date);


--
-- Name: badge_approval_closed_links badge_approval_closed_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_closed_links
    ADD CONSTRAINT badge_approval_closed_links_pkey PRIMARY KEY (token);


--
-- Name: badge_approval_contacts badge_approval_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_contacts
    ADD CONSTRAINT badge_approval_contacts_pkey PRIMARY KEY (id);


--
-- Name: badge_approval_decisions badge_approval_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_decisions
    ADD CONSTRAINT badge_approval_decisions_pkey PRIMARY KEY (id);


--
-- Name: badge_approval_decisions badge_approval_decisions_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_decisions
    ADD CONSTRAINT badge_approval_decisions_unique UNIQUE (recipient_id, item_id);


--
-- Name: badge_approval_recipients badge_approval_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_recipients
    ADD CONSTRAINT badge_approval_recipients_pkey PRIMARY KEY (id);


--
-- Name: badge_approval_recipients badge_approval_recipients_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_recipients
    ADD CONSTRAINT badge_approval_recipients_token_key UNIQUE (token);


--
-- Name: badge_approval_rounds badge_approval_rounds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_rounds
    ADD CONSTRAINT badge_approval_rounds_pkey PRIMARY KEY (id);


--
-- Name: badge_batch_items badge_batch_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batch_items
    ADD CONSTRAINT badge_batch_items_pkey PRIMARY KEY (id);


--
-- Name: badge_batches badge_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batches
    ADD CONSTRAINT badge_batches_pkey PRIMARY KEY (id);


--
-- Name: badge_jobs badge_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_jobs
    ADD CONSTRAINT badge_jobs_pkey PRIMARY KEY (id);


--
-- Name: badge_print_dispatches badge_print_dispatches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_print_dispatches
    ADD CONSTRAINT badge_print_dispatches_pkey PRIMARY KEY (id);


--
-- Name: bd_workspace_members bd_workspace_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bd_workspace_members
    ADD CONSTRAINT bd_workspace_members_pkey PRIMARY KEY (id);


--
-- Name: bd_workspace_members bd_workspace_members_workspace_id_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bd_workspace_members
    ADD CONSTRAINT bd_workspace_members_workspace_id_staff_id_key UNIQUE (workspace_id, staff_id);


--
-- Name: bd_workspaces bd_workspaces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bd_workspaces
    ADD CONSTRAINT bd_workspaces_pkey PRIMARY KEY (id);


--
-- Name: bd_workspaces bd_workspaces_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bd_workspaces
    ADD CONSTRAINT bd_workspaces_slug_key UNIQUE (slug);


--
-- Name: bespoke_delegates bespoke_delegates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_delegates
    ADD CONSTRAINT bespoke_delegates_pkey PRIMARY KEY (id);


--
-- Name: bespoke_projects bespoke_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_projects
    ADD CONSTRAINT bespoke_projects_pkey PRIMARY KEY (id);


--
-- Name: bespoke_tasks bespoke_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_tasks
    ADD CONSTRAINT bespoke_tasks_pkey PRIMARY KEY (id);


--
-- Name: brand_fonts brand_fonts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brand_fonts
    ADD CONSTRAINT brand_fonts_pkey PRIMARY KEY (id);


--
-- Name: build_log_enriched build_log_enriched_commit_sha_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_log_enriched
    ADD CONSTRAINT build_log_enriched_commit_sha_key UNIQUE (commit_sha);


--
-- Name: build_log_enriched build_log_enriched_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_log_enriched
    ADD CONSTRAINT build_log_enriched_pkey PRIMARY KEY (id);


--
-- Name: build_request_files build_request_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_request_files
    ADD CONSTRAINT build_request_files_pkey PRIMARY KEY (id);


--
-- Name: build_request_replies build_request_replies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_request_replies
    ADD CONSTRAINT build_request_replies_pkey PRIMARY KEY (id);


--
-- Name: build_requests build_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_requests
    ADD CONSTRAINT build_requests_pkey PRIMARY KEY (id);


--
-- Name: candidate_applications candidate_applications_candidate_id_requisition_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_applications
    ADD CONSTRAINT candidate_applications_candidate_id_requisition_id_key UNIQUE (candidate_id, requisition_id);


--
-- Name: candidate_applications candidate_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_applications
    ADD CONSTRAINT candidate_applications_pkey PRIMARY KEY (id);


--
-- Name: candidate_emails candidate_emails_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_emails
    ADD CONSTRAINT candidate_emails_pkey PRIMARY KEY (id);


--
-- Name: candidates candidates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidates
    ADD CONSTRAINT candidates_pkey PRIMARY KEY (id);


--
-- Name: canva_tokens canva_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.canva_tokens
    ADD CONSTRAINT canva_tokens_pkey PRIMARY KEY (id);


--
-- Name: canva_tokens canva_tokens_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.canva_tokens
    ADD CONSTRAINT canva_tokens_staff_id_key UNIQUE (staff_id);


--
-- Name: chat_usage chat_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_usage
    ADD CONSTRAINT chat_usage_pkey PRIMARY KEY (id);


--
-- Name: chat_usage chat_usage_used_at_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.chat_usage
    ADD CONSTRAINT chat_usage_used_at_key UNIQUE (used_at);


--
-- Name: cleaning_cycle_template_global cleaning_cycle_template_global_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cleaning_cycle_template_global
    ADD CONSTRAINT cleaning_cycle_template_global_pkey PRIMARY KEY (id);


--
-- Name: commercial_adjusted commercial_adjusted_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_adjusted
    ADD CONSTRAINT commercial_adjusted_event_id_key UNIQUE (event_id);


--
-- Name: commercial_adjusted commercial_adjusted_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_adjusted
    ADD CONSTRAINT commercial_adjusted_pkey PRIMARY KEY (id);


--
-- Name: commercial_approvals commercial_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_approvals
    ADD CONSTRAINT commercial_approvals_pkey PRIMARY KEY (id);


--
-- Name: commercial_inventory commercial_inventory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_inventory
    ADD CONSTRAINT commercial_inventory_pkey PRIMARY KEY (id);


--
-- Name: commercial_scenarios commercial_scenarios_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_scenarios
    ADD CONSTRAINT commercial_scenarios_pkey PRIMARY KEY (id);


--
-- Name: commercial_weekly_snapshots commercial_weekly_snapshots_event_id_week_start_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_weekly_snapshots
    ADD CONSTRAINT commercial_weekly_snapshots_event_id_week_start_key UNIQUE (event_id, week_start);


--
-- Name: commercial_weekly_snapshots commercial_weekly_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_weekly_snapshots
    ADD CONSTRAINT commercial_weekly_snapshots_pkey PRIMARY KEY (id);


--
-- Name: company_figure_history company_figure_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_figure_history
    ADD CONSTRAINT company_figure_history_pkey PRIMARY KEY (id);


--
-- Name: company_figures company_figures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_figures
    ADD CONSTRAINT company_figures_pkey PRIMARY KEY (key);


--
-- Name: company_profile_texts company_profile_texts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_profile_texts
    ADD CONSTRAINT company_profile_texts_pkey PRIMARY KEY (key);


--
-- Name: connected_social_accounts connected_social_accounts_event_id_platform_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connected_social_accounts
    ADD CONSTRAINT connected_social_accounts_event_id_platform_key UNIQUE (event_id, platform);


--
-- Name: connected_social_accounts connected_social_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connected_social_accounts
    ADD CONSTRAINT connected_social_accounts_pkey PRIMARY KEY (id);


--
-- Name: content_campaigns content_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_campaigns
    ADD CONSTRAINT content_campaigns_pkey PRIMARY KEY (id);


--
-- Name: content_guideline_tokens content_guideline_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_guideline_tokens
    ADD CONSTRAINT content_guideline_tokens_pkey PRIMARY KEY (id);


--
-- Name: content_guideline_tokens content_guideline_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_guideline_tokens
    ADD CONSTRAINT content_guideline_tokens_token_hash_key UNIQUE (token_hash);


--
-- Name: content_post_analytics content_post_analytics_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_post_analytics
    ADD CONSTRAINT content_post_analytics_pkey PRIMARY KEY (id);


--
-- Name: content_post_comments content_post_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_post_comments
    ADD CONSTRAINT content_post_comments_pkey PRIMARY KEY (id);


--
-- Name: content_posts content_posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_posts
    ADD CONSTRAINT content_posts_pkey PRIMARY KEY (id);


--
-- Name: content_research_messages content_research_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_research_messages
    ADD CONSTRAINT content_research_messages_pkey PRIMARY KEY (id);


--
-- Name: content_research_sessions content_research_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_research_sessions
    ADD CONSTRAINT content_research_sessions_pkey PRIMARY KEY (id);


--
-- Name: copy_library_bundles copy_library_bundles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_bundles
    ADD CONSTRAINT copy_library_bundles_pkey PRIMARY KEY (id);


--
-- Name: copy_library_bundles copy_library_bundles_review_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_bundles
    ADD CONSTRAINT copy_library_bundles_review_token_key UNIQUE (review_token);


--
-- Name: copy_library_changes copy_library_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_changes
    ADD CONSTRAINT copy_library_changes_pkey PRIMARY KEY (id);


--
-- Name: copy_library_items copy_library_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_items
    ADD CONSTRAINT copy_library_items_pkey PRIMARY KEY (id);


--
-- Name: copy_library_usages copy_library_usages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_usages
    ADD CONSTRAINT copy_library_usages_pkey PRIMARY KEY (id);


--
-- Name: copy_library_versions copy_library_versions_item_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_versions
    ADD CONSTRAINT copy_library_versions_item_id_version_key UNIQUE (item_id, version);


--
-- Name: copy_library_versions copy_library_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_versions
    ADD CONSTRAINT copy_library_versions_pkey PRIMARY KEY (id);


--
-- Name: corporate_allocations corporate_allocations_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_allocations
    ADD CONSTRAINT corporate_allocations_event_id_key UNIQUE (event_id);


--
-- Name: corporate_allocations corporate_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_allocations
    ADD CONSTRAINT corporate_allocations_pkey PRIMARY KEY (id);


--
-- Name: corporate_brand_assets corporate_brand_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_brand_assets
    ADD CONSTRAINT corporate_brand_assets_pkey PRIMARY KEY (id);


--
-- Name: corporate_brand_guidelines corporate_brand_guidelines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_brand_guidelines
    ADD CONSTRAINT corporate_brand_guidelines_pkey PRIMARY KEY (id);


--
-- Name: course_assignments course_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_assignments
    ADD CONSTRAINT course_assignments_pkey PRIMARY KEY (id);


--
-- Name: course_assignments course_assignments_staff_id_course_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_assignments
    ADD CONSTRAINT course_assignments_staff_id_course_id_key UNIQUE (staff_id, course_id);


--
-- Name: course_attempts course_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_attempts
    ADD CONSTRAINT course_attempts_pkey PRIMARY KEY (id);


--
-- Name: course_completions course_completions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_completions
    ADD CONSTRAINT course_completions_pkey PRIMARY KEY (id);


--
-- Name: course_completions course_completions_staff_id_course_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_completions
    ADD CONSTRAINT course_completions_staff_id_course_id_key UNIQUE (staff_id, course_id);


--
-- Name: courses courses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_pkey PRIMARY KEY (id);


--
-- Name: creative_render_jobs creative_render_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creative_render_jobs
    ADD CONSTRAINT creative_render_jobs_pkey PRIMARY KEY (id);


--
-- Name: credential_rotations credential_rotations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credential_rotations
    ADD CONSTRAINT credential_rotations_pkey PRIMARY KEY (credential_id);


--
-- Name: crm_companies crm_companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_companies
    ADD CONSTRAINT crm_companies_pkey PRIMARY KEY (id);


--
-- Name: crm_company_event_links crm_company_event_links_company_id_event_id_role_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_company_event_links
    ADD CONSTRAINT crm_company_event_links_company_id_event_id_role_key UNIQUE (company_id, event_id, role);


--
-- Name: crm_company_event_links crm_company_event_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_company_event_links
    ADD CONSTRAINT crm_company_event_links_pkey PRIMARY KEY (id);


--
-- Name: crm_contact_dne_log crm_contact_dne_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_contact_dne_log
    ADD CONSTRAINT crm_contact_dne_log_pkey PRIMARY KEY (id);


--
-- Name: crm_contact_event_links crm_contact_event_links_contact_id_event_id_role_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_contact_event_links
    ADD CONSTRAINT crm_contact_event_links_contact_id_event_id_role_key UNIQUE (contact_id, event_id, role);


--
-- Name: crm_contact_event_links crm_contact_event_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_contact_event_links
    ADD CONSTRAINT crm_contact_event_links_pkey PRIMARY KEY (id);


--
-- Name: crm_contacts crm_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_contacts
    ADD CONSTRAINT crm_contacts_pkey PRIMARY KEY (id);


--
-- Name: crm_properties crm_properties_entity_type_property_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_properties
    ADD CONSTRAINT crm_properties_entity_type_property_key_key UNIQUE (entity_type, property_key);


--
-- Name: crm_properties crm_properties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_properties
    ADD CONSTRAINT crm_properties_pkey PRIMARY KEY (id);


--
-- Name: crm_property_groups crm_property_groups_entity_type_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_property_groups
    ADD CONSTRAINT crm_property_groups_entity_type_key_key UNIQUE (entity_type, key);


--
-- Name: crm_property_groups crm_property_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_property_groups
    ADD CONSTRAINT crm_property_groups_pkey PRIMARY KEY (id);


--
-- Name: dept_course_gen_jobs dept_course_gen_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dept_course_gen_jobs
    ADD CONSTRAINT dept_course_gen_jobs_pkey PRIMARY KEY (id);


--
-- Name: doc_types doc_types_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_types
    ADD CONSTRAINT doc_types_key_key UNIQUE (key);


--
-- Name: doc_types doc_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_types
    ADD CONSTRAINT doc_types_pkey PRIMARY KEY (id);


--
-- Name: doc_types doc_types_slug_prefix_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_types
    ADD CONSTRAINT doc_types_slug_prefix_key UNIQUE (slug_prefix);


--
-- Name: docuhub_audit_log docuhub_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_audit_log
    ADD CONSTRAINT docuhub_audit_log_pkey PRIMARY KEY (id);


--
-- Name: docuhub_documents docuhub_documents_doc_type_id_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_documents
    ADD CONSTRAINT docuhub_documents_doc_type_id_slug_key UNIQUE (doc_type_id, slug);


--
-- Name: docuhub_documents docuhub_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_documents
    ADD CONSTRAINT docuhub_documents_pkey PRIMARY KEY (id);


--
-- Name: documents documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_pkey PRIMARY KEY (id);


--
-- Name: email_campaign_recipients email_campaign_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaign_recipients
    ADD CONSTRAINT email_campaign_recipients_pkey PRIMARY KEY (id);


--
-- Name: email_campaigns email_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT email_campaigns_pkey PRIMARY KEY (id);


--
-- Name: email_lists email_lists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_lists
    ADD CONSTRAINT email_lists_pkey PRIMARY KEY (id);


--
-- Name: email_log email_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_log
    ADD CONSTRAINT email_log_pkey PRIMARY KEY (id);


--
-- Name: email_mailbox_scans email_mailbox_scans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_mailbox_scans
    ADD CONSTRAINT email_mailbox_scans_pkey PRIMARY KEY (mailbox);


--
-- Name: email_template_reviews email_template_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_template_reviews
    ADD CONSTRAINT email_template_reviews_pkey PRIMARY KEY (template_id, event_id);


--
-- Name: email_template_sends email_template_sends_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_template_sends
    ADD CONSTRAINT email_template_sends_pkey PRIMARY KEY (id);


--
-- Name: email_templates email_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_templates
    ADD CONSTRAINT email_templates_pkey PRIMARY KEY (id);


--
-- Name: email_templates email_templates_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_templates
    ADD CONSTRAINT email_templates_slug_key UNIQUE (slug);


--
-- Name: email_threads email_threads_event_id_scope_key_sender_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_threads
    ADD CONSTRAINT email_threads_event_id_scope_key_sender_email_key UNIQUE (event_id, scope_key, sender_email);


--
-- Name: email_threads email_threads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_threads
    ADD CONSTRAINT email_threads_pkey PRIMARY KEY (id);


--
-- Name: event_access_assignments event_access_assignments_event_id_staff_id_role_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_access_assignments
    ADD CONSTRAINT event_access_assignments_event_id_staff_id_role_id_key UNIQUE (event_id, staff_id, role_id);


--
-- Name: event_access_assignments event_access_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_access_assignments
    ADD CONSTRAINT event_access_assignments_pkey PRIMARY KEY (id);


--
-- Name: event_agenda_deleted_sessions event_agenda_deleted_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_deleted_sessions
    ADD CONSTRAINT event_agenda_deleted_sessions_pkey PRIMARY KEY (id);


--
-- Name: event_agenda event_agenda_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda
    ADD CONSTRAINT event_agenda_pkey PRIMARY KEY (id);


--
-- Name: event_agenda_rooms event_agenda_rooms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_rooms
    ADD CONSTRAINT event_agenda_rooms_pkey PRIMARY KEY (id);


--
-- Name: event_agenda_rooms event_agenda_rooms_track_id_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_rooms
    ADD CONSTRAINT event_agenda_rooms_track_id_name_key UNIQUE (track_id, name);


--
-- Name: event_agenda_session_speakers event_agenda_session_speakers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_session_speakers
    ADD CONSTRAINT event_agenda_session_speakers_pkey PRIMARY KEY (session_id, speaker_id, role_tag_id);


--
-- Name: event_agenda_sessions event_agenda_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_sessions
    ADD CONSTRAINT event_agenda_sessions_pkey PRIMARY KEY (id);


--
-- Name: event_agenda_track_konfhub_links event_agenda_track_konfhub_links_konfhub_track_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_track_konfhub_links
    ADD CONSTRAINT event_agenda_track_konfhub_links_konfhub_track_id_key UNIQUE (konfhub_track_id);


--
-- Name: event_agenda_track_konfhub_links event_agenda_track_konfhub_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_track_konfhub_links
    ADD CONSTRAINT event_agenda_track_konfhub_links_pkey PRIMARY KEY (id);


--
-- Name: event_agenda_tracks event_agenda_tracks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_tracks
    ADD CONSTRAINT event_agenda_tracks_pkey PRIMARY KEY (id);


--
-- Name: event_brand_assets event_brand_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_brand_assets
    ADD CONSTRAINT event_brand_assets_pkey PRIMARY KEY (id);


--
-- Name: event_brand_guidelines event_brand_guidelines_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_brand_guidelines
    ADD CONSTRAINT event_brand_guidelines_event_id_key UNIQUE (event_id);


--
-- Name: event_brand_guidelines event_brand_guidelines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_brand_guidelines
    ADD CONSTRAINT event_brand_guidelines_pkey PRIMARY KEY (id);


--
-- Name: event_briefs event_briefs_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_briefs
    ADD CONSTRAINT event_briefs_event_id_key UNIQUE (event_id);


--
-- Name: event_briefs event_briefs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_briefs
    ADD CONSTRAINT event_briefs_pkey PRIMARY KEY (id);


--
-- Name: event_budget_allocations event_budget_allocations_event_id_category_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_budget_allocations
    ADD CONSTRAINT event_budget_allocations_event_id_category_id_key UNIQUE (event_id, category_id);


--
-- Name: event_budget_allocations event_budget_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_budget_allocations
    ADD CONSTRAINT event_budget_allocations_pkey PRIMARY KEY (id);


--
-- Name: event_budgets event_budgets_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_budgets
    ADD CONSTRAINT event_budgets_event_id_key UNIQUE (event_id);


--
-- Name: event_budgets event_budgets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_budgets
    ADD CONSTRAINT event_budgets_pkey PRIMARY KEY (id);


--
-- Name: event_checklist event_checklist_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_checklist
    ADD CONSTRAINT event_checklist_pkey PRIMARY KEY (id);


--
-- Name: event_client_approval_contacts event_client_approval_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_client_approval_contacts
    ADD CONSTRAINT event_client_approval_contacts_pkey PRIMARY KEY (id);


--
-- Name: event_compiled_reference event_compiled_reference_event_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_compiled_reference
    ADD CONSTRAINT event_compiled_reference_event_id_version_key UNIQUE (event_id, version);


--
-- Name: event_compiled_reference event_compiled_reference_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_compiled_reference
    ADD CONSTRAINT event_compiled_reference_pkey PRIMARY KEY (id);


--
-- Name: event_deals event_deals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_deals
    ADD CONSTRAINT event_deals_pkey PRIMARY KEY (id);


--
-- Name: event_delegates event_delegates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_delegates
    ADD CONSTRAINT event_delegates_pkey PRIMARY KEY (id);


--
-- Name: event_details_field_changes event_details_field_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_details_field_changes
    ADD CONSTRAINT event_details_field_changes_pkey PRIMARY KEY (id);


--
-- Name: event_expenses event_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_expenses
    ADD CONSTRAINT event_expenses_pkey PRIMARY KEY (id);


--
-- Name: event_form_schemas event_form_schemas_event_id_form_type_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_form_schemas
    ADD CONSTRAINT event_form_schemas_event_id_form_type_key UNIQUE (event_id, form_type);


--
-- Name: event_form_schemas event_form_schemas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_form_schemas
    ADD CONSTRAINT event_form_schemas_pkey PRIMARY KEY (id);


--
-- Name: event_hubspot_forms event_hubspot_forms_event_id_form_type_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_hubspot_forms
    ADD CONSTRAINT event_hubspot_forms_event_id_form_type_key UNIQUE (event_id, form_type);


--
-- Name: event_hubspot_forms event_hubspot_forms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_hubspot_forms
    ADD CONSTRAINT event_hubspot_forms_pkey PRIMARY KEY (id);


--
-- Name: event_konfhub_roles event_konfhub_roles_event_id_tag_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_konfhub_roles
    ADD CONSTRAINT event_konfhub_roles_event_id_tag_id_key UNIQUE (event_id, tag_id);


--
-- Name: event_konfhub_roles event_konfhub_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_konfhub_roles
    ADD CONSTRAINT event_konfhub_roles_pkey PRIMARY KEY (id);


--
-- Name: event_konfhub_tag_map event_konfhub_tag_map_event_id_kind_label_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_konfhub_tag_map
    ADD CONSTRAINT event_konfhub_tag_map_event_id_kind_label_key UNIQUE (event_id, kind, label);


--
-- Name: event_konfhub_tag_map event_konfhub_tag_map_event_id_kind_tag_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_konfhub_tag_map
    ADD CONSTRAINT event_konfhub_tag_map_event_id_kind_tag_id_key UNIQUE (event_id, kind, tag_id);


--
-- Name: event_konfhub_tag_map event_konfhub_tag_map_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_konfhub_tag_map
    ADD CONSTRAINT event_konfhub_tag_map_pkey PRIMARY KEY (id);


--
-- Name: event_media_days event_media_days_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_media_days
    ADD CONSTRAINT event_media_days_pkey PRIMARY KEY (event_id, day);


--
-- Name: event_messaging_doc_clarifications event_messaging_doc_clarifications_doc_id_question_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_clarifications
    ADD CONSTRAINT event_messaging_doc_clarifications_doc_id_question_key_key UNIQUE (doc_id, question_key);


--
-- Name: event_messaging_doc_clarifications event_messaging_doc_clarifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_clarifications
    ADD CONSTRAINT event_messaging_doc_clarifications_pkey PRIMARY KEY (id);


--
-- Name: event_messaging_doc_edits event_messaging_doc_edits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_edits
    ADD CONSTRAINT event_messaging_doc_edits_pkey PRIMARY KEY (id);


--
-- Name: event_messaging_docs event_messaging_docs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_docs
    ADD CONSTRAINT event_messaging_docs_pkey PRIMARY KEY (id);


--
-- Name: event_pr_contacts event_pr_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_pr_contacts
    ADD CONSTRAINT event_pr_contacts_pkey PRIMARY KEY (event_id, staff_id);


--
-- Name: event_pr_settings event_pr_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_pr_settings
    ADD CONSTRAINT event_pr_settings_pkey PRIMARY KEY (event_id);


--
-- Name: event_properties event_properties_event_id_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_properties
    ADD CONSTRAINT event_properties_event_id_key_key UNIQUE (event_id, key);


--
-- Name: event_properties event_properties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_properties
    ADD CONSTRAINT event_properties_pkey PRIMARY KEY (id);


--
-- Name: event_public_figure_approvers event_public_figure_approvers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_approvers
    ADD CONSTRAINT event_public_figure_approvers_pkey PRIMARY KEY (id);


--
-- Name: event_public_figure_changes event_public_figure_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_changes
    ADD CONSTRAINT event_public_figure_changes_pkey PRIMARY KEY (id);


--
-- Name: event_public_figure_decisions event_public_figure_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_decisions
    ADD CONSTRAINT event_public_figure_decisions_pkey PRIMARY KEY (id);


--
-- Name: event_public_figure_reviewers event_public_figure_reviewers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_reviewers
    ADD CONSTRAINT event_public_figure_reviewers_pkey PRIMARY KEY (id);


--
-- Name: event_public_figure_reviewers event_public_figure_reviewers_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_reviewers
    ADD CONSTRAINT event_public_figure_reviewers_token_key UNIQUE (token);


--
-- Name: event_public_figure_reviews event_public_figure_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_reviews
    ADD CONSTRAINT event_public_figure_reviews_pkey PRIMARY KEY (id);


--
-- Name: event_public_figure_reviews event_public_figure_reviews_review_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_reviews
    ADD CONSTRAINT event_public_figure_reviews_review_token_key UNIQUE (review_token);


--
-- Name: event_public_figure_usages event_public_figure_usages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_usages
    ADD CONSTRAINT event_public_figure_usages_pkey PRIMARY KEY (id);


--
-- Name: event_public_figure_versions event_public_figure_versions_figure_id_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_versions
    ADD CONSTRAINT event_public_figure_versions_figure_id_version_key UNIQUE (figure_id, version);


--
-- Name: event_public_figure_versions event_public_figure_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_versions
    ADD CONSTRAINT event_public_figure_versions_pkey PRIMARY KEY (id);


--
-- Name: event_public_figures event_public_figures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figures
    ADD CONSTRAINT event_public_figures_pkey PRIMARY KEY (id);


--
-- Name: event_raci_approvals event_raci_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_approvals
    ADD CONSTRAINT event_raci_approvals_pkey PRIMARY KEY (id);


--
-- Name: event_raci_checkpoints event_raci_checkpoints_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_checkpoints
    ADD CONSTRAINT event_raci_checkpoints_pkey PRIMARY KEY (id);


--
-- Name: event_raci_config event_raci_config_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_config
    ADD CONSTRAINT event_raci_config_event_id_key UNIQUE (event_id);


--
-- Name: event_raci_config event_raci_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_config
    ADD CONSTRAINT event_raci_config_pkey PRIMARY KEY (id);


--
-- Name: event_raci_history event_raci_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_history
    ADD CONSTRAINT event_raci_history_pkey PRIMARY KEY (id);


--
-- Name: event_raci_master event_raci_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_master
    ADD CONSTRAINT event_raci_master_pkey PRIMARY KEY (id);


--
-- Name: event_raci_overrides event_raci_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_overrides
    ADD CONSTRAINT event_raci_overrides_pkey PRIMARY KEY (id);


--
-- Name: event_rule_overrides event_rule_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_rule_overrides
    ADD CONSTRAINT event_rule_overrides_pkey PRIMARY KEY (id);


--
-- Name: event_screen_link_downloads event_screen_link_downloads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_link_downloads
    ADD CONSTRAINT event_screen_link_downloads_pkey PRIMARY KEY (link_id, session_id);


--
-- Name: event_screen_links event_screen_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_links
    ADD CONSTRAINT event_screen_links_pkey PRIMARY KEY (id);


--
-- Name: event_screen_links event_screen_links_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_links
    ADD CONSTRAINT event_screen_links_token_key UNIQUE (token);


--
-- Name: event_screen_sessions event_screen_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_sessions
    ADD CONSTRAINT event_screen_sessions_pkey PRIMARY KEY (session_id);


--
-- Name: event_screen_settings event_screen_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_settings
    ADD CONSTRAINT event_screen_settings_pkey PRIMARY KEY (event_id);


--
-- Name: event_showcall_cues event_showcall_cues_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_showcall_cues
    ADD CONSTRAINT event_showcall_cues_pkey PRIMARY KEY (id);


--
-- Name: event_sites event_sites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_sites
    ADD CONSTRAINT event_sites_pkey PRIMARY KEY (id);


--
-- Name: event_social_accounts event_social_accounts_event_id_platform_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_social_accounts
    ADD CONSTRAINT event_social_accounts_event_id_platform_key UNIQUE (event_id, platform);


--
-- Name: event_social_accounts event_social_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_social_accounts
    ADD CONSTRAINT event_social_accounts_pkey PRIMARY KEY (id);


--
-- Name: event_speakers event_speakers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_speakers
    ADD CONSTRAINT event_speakers_pkey PRIMARY KEY (id);


--
-- Name: event_sponsors event_sponsors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_sponsors
    ADD CONSTRAINT event_sponsors_pkey PRIMARY KEY (id);


--
-- Name: event_staff event_staff_event_id_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_staff
    ADD CONSTRAINT event_staff_event_id_staff_id_key UNIQUE (event_id, staff_id);


--
-- Name: event_staff event_staff_hrms_allocation_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_staff
    ADD CONSTRAINT event_staff_hrms_allocation_id_key UNIQUE (hrms_allocation_id);


--
-- Name: event_staff event_staff_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_staff
    ADD CONSTRAINT event_staff_pkey PRIMARY KEY (id);


--
-- Name: event_table_screens_live event_table_screens_live_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_table_screens_live
    ADD CONSTRAINT event_table_screens_live_pkey PRIMARY KEY (event_id);


--
-- Name: event_task_templates event_task_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_task_templates
    ADD CONSTRAINT event_task_templates_pkey PRIMARY KEY (id);


--
-- Name: event_team_members event_team_members_invite_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_team_members
    ADD CONSTRAINT event_team_members_invite_token_key UNIQUE (invite_token);


--
-- Name: event_team_members event_team_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_team_members
    ADD CONSTRAINT event_team_members_pkey PRIMARY KEY (id);


--
-- Name: event_thumbnail_settings event_thumbnail_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_thumbnail_settings
    ADD CONSTRAINT event_thumbnail_settings_pkey PRIMARY KEY (event_id);


--
-- Name: event_travel_settings event_travel_settings_det_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_travel_settings
    ADD CONSTRAINT event_travel_settings_det_token_key UNIQUE (det_token);


--
-- Name: event_travel_settings event_travel_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_travel_settings
    ADD CONSTRAINT event_travel_settings_pkey PRIMARY KEY (event_id);


--
-- Name: event_umbrellas event_umbrellas_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_umbrellas
    ADD CONSTRAINT event_umbrellas_pkey PRIMARY KEY (id);


--
-- Name: event_umbrellas event_umbrellas_staff_portal_umbrella_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_umbrellas
    ADD CONSTRAINT event_umbrellas_staff_portal_umbrella_id_key UNIQUE (staff_portal_umbrella_id);


--
-- Name: event_validation_rules event_validation_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_validation_rules
    ADD CONSTRAINT event_validation_rules_pkey PRIMARY KEY (id);


--
-- Name: event_video_kit event_video_kit_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_video_kit
    ADD CONSTRAINT event_video_kit_event_id_key UNIQUE (event_id);


--
-- Name: event_video_kit event_video_kit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_video_kit
    ADD CONSTRAINT event_video_kit_pkey PRIMARY KEY (id);


--
-- Name: event_vips event_vips_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_vips
    ADD CONSTRAINT event_vips_pkey PRIMARY KEY (id);


--
-- Name: event_websites event_websites_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_websites
    ADD CONSTRAINT event_websites_event_id_key UNIQUE (event_id);


--
-- Name: event_websites event_websites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_websites
    ADD CONSTRAINT event_websites_pkey PRIMARY KEY (id);


--
-- Name: event_websites event_websites_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_websites
    ADD CONSTRAINT event_websites_slug_key UNIQUE (slug);


--
-- Name: event_youtube_channel event_youtube_channel_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_youtube_channel
    ADD CONSTRAINT event_youtube_channel_pkey PRIMARY KEY (event_id);


--
-- Name: events events_hrms_project_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_hrms_project_id_key UNIQUE (hrms_project_id);


--
-- Name: events events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_pkey PRIMARY KEY (id);


--
-- Name: events events_staff_portal_umbrella_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_staff_portal_umbrella_id_key UNIQUE (staff_portal_umbrella_id);


--
-- Name: expense_categories expense_categories_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_name_key UNIQUE (name);


--
-- Name: expense_categories expense_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_pkey PRIMARY KEY (id);


--
-- Name: expense_claims expense_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_claims
    ADD CONSTRAINT expense_claims_pkey PRIMARY KEY (id);


--
-- Name: feature_activity feature_activity_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feature_activity
    ADD CONSTRAINT feature_activity_pkey PRIMARY KEY (id);


--
-- Name: finance_cost_config finance_cost_config_period_month_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finance_cost_config
    ADD CONSTRAINT finance_cost_config_period_month_key UNIQUE (period_month);


--
-- Name: finance_cost_config finance_cost_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finance_cost_config
    ADD CONSTRAINT finance_cost_config_pkey PRIMARY KEY (id);


--
-- Name: finance_work_logs finance_work_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finance_work_logs
    ADD CONSTRAINT finance_work_logs_pkey PRIMARY KEY (id);


--
-- Name: form_schema_defaults form_schema_defaults_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_schema_defaults
    ADD CONSTRAINT form_schema_defaults_pkey PRIMARY KEY (form_type);


--
-- Name: fp_approval_rules fp_approval_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_rules
    ADD CONSTRAINT fp_approval_rules_pkey PRIMARY KEY (id);


--
-- Name: fp_approval_steps fp_approval_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_steps
    ADD CONSTRAINT fp_approval_steps_pkey PRIMARY KEY (id);


--
-- Name: fp_audit_log fp_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_audit_log
    ADD CONSTRAINT fp_audit_log_pkey PRIMARY KEY (id);


--
-- Name: fp_comments fp_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_comments
    ADD CONSTRAINT fp_comments_pkey PRIMARY KEY (id);


--
-- Name: fp_commitments fp_commitments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_commitments
    ADD CONSTRAINT fp_commitments_pkey PRIMARY KEY (id);


--
-- Name: fp_documents fp_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_documents
    ADD CONSTRAINT fp_documents_pkey PRIMARY KEY (id);


--
-- Name: fp_documents fp_documents_storage_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_documents
    ADD CONSTRAINT fp_documents_storage_path_key UNIQUE (storage_path);


--
-- Name: fp_email_log fp_email_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_email_log
    ADD CONSTRAINT fp_email_log_pkey PRIMARY KEY (key);


--
-- Name: fp_exchange_rates fp_exchange_rates_currency_month_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_exchange_rates
    ADD CONSTRAINT fp_exchange_rates_currency_month_key UNIQUE (currency, month);


--
-- Name: fp_exchange_rates fp_exchange_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_exchange_rates
    ADD CONSTRAINT fp_exchange_rates_pkey PRIMARY KEY (id);


--
-- Name: fp_expense_groups fp_expense_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_expense_groups
    ADD CONSTRAINT fp_expense_groups_pkey PRIMARY KEY (code);


--
-- Name: fp_expense_types fp_expense_types_group_code_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_expense_types
    ADD CONSTRAINT fp_expense_types_group_code_name_key UNIQUE (group_code, name);


--
-- Name: fp_expense_types fp_expense_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_expense_types
    ADD CONSTRAINT fp_expense_types_pkey PRIMARY KEY (id);


--
-- Name: fp_offices fp_offices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_offices
    ADD CONSTRAINT fp_offices_pkey PRIMARY KEY (code);


--
-- Name: fp_payment_runs fp_payment_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payment_runs
    ADD CONSTRAINT fp_payment_runs_pkey PRIMARY KEY (id);


--
-- Name: fp_payment_runs fp_payment_runs_run_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payment_runs
    ADD CONSTRAINT fp_payment_runs_run_date_key UNIQUE (run_date);


--
-- Name: fp_payments fp_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payments
    ADD CONSTRAINT fp_payments_pkey PRIMARY KEY (id);


--
-- Name: fp_payments fp_payments_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payments
    ADD CONSTRAINT fp_payments_request_id_key UNIQUE (request_id);


--
-- Name: fp_requests fp_requests_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_number_key UNIQUE (number);


--
-- Name: fp_requests fp_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_pkey PRIMARY KEY (id);


--
-- Name: fp_role_assignments fp_role_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_role_assignments
    ADD CONSTRAINT fp_role_assignments_pkey PRIMARY KEY (id);


--
-- Name: fp_run_items fp_run_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_run_items
    ADD CONSTRAINT fp_run_items_pkey PRIMARY KEY (run_id, request_id);


--
-- Name: fp_subscriptions fp_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_subscriptions
    ADD CONSTRAINT fp_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: github_pr_reviews github_pr_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.github_pr_reviews
    ADD CONSTRAINT github_pr_reviews_pkey PRIMARY KEY (id);


--
-- Name: github_pr_reviews github_pr_reviews_pr_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.github_pr_reviews
    ADD CONSTRAINT github_pr_reviews_pr_number_key UNIQUE (pr_number);


--
-- Name: global_integration_secrets global_integration_secrets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_integration_secrets
    ADD CONSTRAINT global_integration_secrets_pkey PRIMARY KEY (id);


--
-- Name: google_connections google_connections_email_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.google_connections
    ADD CONSTRAINT google_connections_email_unique UNIQUE (google_account_email);


--
-- Name: google_connections google_org_connection_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.google_connections
    ADD CONSTRAINT google_org_connection_pkey PRIMARY KEY (id);


--
-- Name: guest_invite_sends guest_invite_sends_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.guest_invite_sends
    ADD CONSTRAINT guest_invite_sends_pkey PRIMARY KEY (id);


--
-- Name: hr_alerts hr_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hr_alerts
    ADD CONSTRAINT hr_alerts_pkey PRIMARY KEY (id);


--
-- Name: hr_cost_config hr_cost_config_period_month_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hr_cost_config
    ADD CONSTRAINT hr_cost_config_period_month_key UNIQUE (period_month);


--
-- Name: hr_cost_config hr_cost_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hr_cost_config
    ADD CONSTRAINT hr_cost_config_pkey PRIMARY KEY (id);


--
-- Name: hr_work_logs hr_work_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hr_work_logs
    ADD CONSTRAINT hr_work_logs_pkey PRIMARY KEY (id);


--
-- Name: hrms_role_access_map hrms_role_access_map_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hrms_role_access_map
    ADD CONSTRAINT hrms_role_access_map_pkey PRIMARY KEY (id);


--
-- Name: hrms_role_access_map hrms_role_access_map_role_type_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hrms_role_access_map
    ADD CONSTRAINT hrms_role_access_map_role_type_key UNIQUE (role_type);


--
-- Name: hubspot_form_sync_health hubspot_form_sync_health_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hubspot_form_sync_health
    ADD CONSTRAINT hubspot_form_sync_health_pkey PRIMARY KEY (hubspot_form_id);


--
-- Name: hubspot_webhook_errors hubspot_webhook_errors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hubspot_webhook_errors
    ADD CONSTRAINT hubspot_webhook_errors_pkey PRIMARY KEY (id);


--
-- Name: intelligence_reports intelligence_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.intelligence_reports
    ADD CONSTRAINT intelligence_reports_pkey PRIMARY KEY (id);


--
-- Name: interview_rounds interview_rounds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interview_rounds
    ADD CONSTRAINT interview_rounds_pkey PRIMARY KEY (id);


--
-- Name: job_requisitions job_requisitions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_requisitions
    ADD CONSTRAINT job_requisitions_pkey PRIMARY KEY (id);


--
-- Name: kb_field_registry kb_field_registry_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_field_registry
    ADD CONSTRAINT kb_field_registry_pkey PRIMARY KEY (id);


--
-- Name: kb_field_registry kb_field_registry_processor_type_field_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_field_registry
    ADD CONSTRAINT kb_field_registry_processor_type_field_name_key UNIQUE (processor_type, field_name);


--
-- Name: kb_gap_sessions kb_gap_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_gap_sessions
    ADD CONSTRAINT kb_gap_sessions_pkey PRIMARY KEY (id);


--
-- Name: kb_ingest_jobs kb_ingest_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_ingest_jobs
    ADD CONSTRAINT kb_ingest_jobs_pkey PRIMARY KEY (id);


--
-- Name: kb_intel_config kb_intel_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_config
    ADD CONSTRAINT kb_intel_config_pkey PRIMARY KEY (id);


--
-- Name: kb_intel_items kb_intel_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_items
    ADD CONSTRAINT kb_intel_items_pkey PRIMARY KEY (id);


--
-- Name: kb_intel_items kb_intel_items_url_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_items
    ADD CONSTRAINT kb_intel_items_url_key UNIQUE (url);


--
-- Name: kb_intel_runs kb_intel_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_runs
    ADD CONSTRAINT kb_intel_runs_pkey PRIMARY KEY (id);


--
-- Name: kb_intel_sources kb_intel_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_sources
    ADD CONSTRAINT kb_intel_sources_pkey PRIMARY KEY (id);


--
-- Name: kb_processor_changelog kb_processor_changelog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_processor_changelog
    ADD CONSTRAINT kb_processor_changelog_pkey PRIMARY KEY (id);


--
-- Name: leave_types leave_types_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_types
    ADD CONSTRAINT leave_types_code_key UNIQUE (code);


--
-- Name: leave_types leave_types_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_types
    ADD CONSTRAINT leave_types_name_key UNIQUE (name);


--
-- Name: leave_types leave_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_types
    ADD CONSTRAINT leave_types_pkey PRIMARY KEY (id);


--
-- Name: login_attempts login_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_attempts
    ADD CONSTRAINT login_attempts_pkey PRIMARY KEY (id);


--
-- Name: market_intel_companies market_intel_companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_companies
    ADD CONSTRAINT market_intel_companies_pkey PRIMARY KEY (id);


--
-- Name: market_intel_jobs market_intel_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_jobs
    ADD CONSTRAINT market_intel_jobs_pkey PRIMARY KEY (id);


--
-- Name: market_intel_scans market_intel_scans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_scans
    ADD CONSTRAINT market_intel_scans_pkey PRIMARY KEY (id);


--
-- Name: market_intel_speakers market_intel_speakers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_speakers
    ADD CONSTRAINT market_intel_speakers_pkey PRIMARY KEY (id);


--
-- Name: media_interest_requests media_interest_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_interest_requests
    ADD CONSTRAINT media_interest_requests_pkey PRIMARY KEY (id);


--
-- Name: media_interest_requests media_interest_requests_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_interest_requests
    ADD CONSTRAINT media_interest_requests_token_key UNIQUE (token);


--
-- Name: memento_batch_items memento_batch_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_batch_items
    ADD CONSTRAINT memento_batch_items_pkey PRIMARY KEY (id);


--
-- Name: memento_batch_items memento_batch_items_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_batch_items
    ADD CONSTRAINT memento_batch_items_unique UNIQUE (batch_id, speaker_id);


--
-- Name: memento_batches memento_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_batches
    ADD CONSTRAINT memento_batches_pkey PRIMARY KEY (id);


--
-- Name: memento_dispatches memento_dispatches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_dispatches
    ADD CONSTRAINT memento_dispatches_pkey PRIMARY KEY (id);


--
-- Name: messaging_doc_audit messaging_doc_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messaging_doc_audit
    ADD CONSTRAINT messaging_doc_audit_pkey PRIMARY KEY (id);


--
-- Name: module_access module_access_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.module_access
    ADD CONSTRAINT module_access_pkey PRIMARY KEY (id);


--
-- Name: module_access module_access_staff_id_module_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.module_access
    ADD CONSTRAINT module_access_staff_id_module_key_key UNIQUE (staff_id, module_key);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: offices offices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.offices
    ADD CONSTRAINT offices_pkey PRIMARY KEY (id);


--
-- Name: onboarding_template_tasks onboarding_template_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_template_tasks
    ADD CONSTRAINT onboarding_template_tasks_pkey PRIMARY KEY (id);


--
-- Name: onboarding_templates onboarding_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_templates
    ADD CONSTRAINT onboarding_templates_pkey PRIMARY KEY (id);


--
-- Name: staff_contracts one_active_contract; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_contracts
    ADD CONSTRAINT one_active_contract UNIQUE (staff_id, employment_status) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: ops_access_audit ops_access_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_access_audit
    ADD CONSTRAINT ops_access_audit_pkey PRIMARY KEY (id);


--
-- Name: ops_document_reminders ops_document_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_document_reminders
    ADD CONSTRAINT ops_document_reminders_pkey PRIMARY KEY (id);


--
-- Name: ops_event_vendors ops_event_vendors_event_vendor_purpose_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_event_vendors
    ADD CONSTRAINT ops_event_vendors_event_vendor_purpose_key UNIQUE (event_id, vendor_id, purpose);


--
-- Name: ops_event_vendors ops_event_vendors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_event_vendors
    ADD CONSTRAINT ops_event_vendors_pkey PRIMARY KEY (id);


--
-- Name: ops_event_vendors ops_event_vendors_umbrella_vendor_purpose_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_event_vendors
    ADD CONSTRAINT ops_event_vendors_umbrella_vendor_purpose_key UNIQUE (umbrella_id, vendor_id, purpose);


--
-- Name: ops_license_batch_items ops_license_batch_items_batch_id_speaker_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batch_items
    ADD CONSTRAINT ops_license_batch_items_batch_id_speaker_id_key UNIQUE (batch_id, speaker_id);


--
-- Name: ops_license_batch_items ops_license_batch_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batch_items
    ADD CONSTRAINT ops_license_batch_items_pkey PRIMARY KEY (id);


--
-- Name: ops_license_batches ops_license_batches_event_id_batch_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_event_id_batch_number_key UNIQUE (event_id, batch_number);


--
-- Name: ops_license_batches ops_license_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_pkey PRIMARY KEY (id);


--
-- Name: ops_license_batches ops_license_batches_umbrella_batch_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_umbrella_batch_number_key UNIQUE (umbrella_id, batch_number);


--
-- Name: ops_license_file_batches ops_license_file_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_file_batches
    ADD CONSTRAINT ops_license_file_batches_pkey PRIMARY KEY (file_id, batch_id);


--
-- Name: ops_license_files ops_license_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_files
    ADD CONSTRAINT ops_license_files_pkey PRIMARY KEY (id);


--
-- Name: ops_section_assignments ops_section_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_section_assignments
    ADD CONSTRAINT ops_section_assignments_pkey PRIMARY KEY (id);


--
-- Name: ops_vendor_auth_events ops_vendor_auth_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_auth_events
    ADD CONSTRAINT ops_vendor_auth_events_pkey PRIMARY KEY (id);


--
-- Name: ops_vendor_contacts ops_vendor_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_contacts
    ADD CONSTRAINT ops_vendor_contacts_pkey PRIMARY KEY (id);


--
-- Name: ops_vendor_otps ops_vendor_otps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_otps
    ADD CONSTRAINT ops_vendor_otps_pkey PRIMARY KEY (id);


--
-- Name: ops_vendor_sessions ops_vendor_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_sessions
    ADD CONSTRAINT ops_vendor_sessions_pkey PRIMARY KEY (id);


--
-- Name: ops_vendor_sessions ops_vendor_sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_sessions
    ADD CONSTRAINT ops_vendor_sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: ops_vendor_terms_acceptances ops_vendor_terms_acceptances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_terms_acceptances
    ADD CONSTRAINT ops_vendor_terms_acceptances_pkey PRIMARY KEY (id);


--
-- Name: ops_vendor_terms_acceptances ops_vendor_terms_acceptances_vendor_user_id_terms_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_terms_acceptances
    ADD CONSTRAINT ops_vendor_terms_acceptances_vendor_user_id_terms_version_key UNIQUE (vendor_user_id, terms_version);


--
-- Name: ops_vendor_tokens ops_vendor_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_tokens
    ADD CONSTRAINT ops_vendor_tokens_pkey PRIMARY KEY (id);


--
-- Name: ops_vendor_tokens ops_vendor_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_tokens
    ADD CONSTRAINT ops_vendor_tokens_token_hash_key UNIQUE (token_hash);


--
-- Name: ops_vendor_users ops_vendor_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_users
    ADD CONSTRAINT ops_vendor_users_pkey PRIMARY KEY (id);


--
-- Name: ops_vendors ops_vendors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendors
    ADD CONSTRAINT ops_vendors_pkey PRIMARY KEY (id);


--
-- Name: overhead_config overhead_config_component_period_month_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.overhead_config
    ADD CONSTRAINT overhead_config_component_period_month_key UNIQUE (component, period_month);


--
-- Name: overhead_config overhead_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.overhead_config
    ADD CONSTRAINT overhead_config_pkey PRIMARY KEY (id);


--
-- Name: overhead_event_allocations overhead_event_allocations_event_id_component_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.overhead_event_allocations
    ADD CONSTRAINT overhead_event_allocations_event_id_component_key UNIQUE (event_id, component);


--
-- Name: overhead_event_allocations overhead_event_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.overhead_event_allocations
    ADD CONSTRAINT overhead_event_allocations_pkey PRIMARY KEY (id);


--
-- Name: performance_reviews performance_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_reviews
    ADD CONSTRAINT performance_reviews_pkey PRIMARY KEY (id);


--
-- Name: pilot_checklist_items pilot_checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pilot_checklist_items
    ADD CONSTRAINT pilot_checklist_items_pkey PRIMARY KEY (id);


--
-- Name: pilot_project_members pilot_project_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pilot_project_members
    ADD CONSTRAINT pilot_project_members_pkey PRIMARY KEY (id);


--
-- Name: pilot_project_members pilot_project_members_project_id_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pilot_project_members
    ADD CONSTRAINT pilot_project_members_project_id_staff_id_key UNIQUE (project_id, staff_id);


--
-- Name: pilot_projects pilot_projects_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pilot_projects
    ADD CONSTRAINT pilot_projects_name_key UNIQUE (name);


--
-- Name: pilot_projects pilot_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pilot_projects
    ADD CONSTRAINT pilot_projects_pkey PRIMARY KEY (id);


--
-- Name: platform_api_access_log platform_api_access_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_api_access_log
    ADD CONSTRAINT platform_api_access_log_pkey PRIMARY KEY (id);


--
-- Name: platform_api_tokens platform_api_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_api_tokens
    ADD CONSTRAINT platform_api_tokens_pkey PRIMARY KEY (id);


--
-- Name: platform_api_tokens platform_api_tokens_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_api_tokens
    ADD CONSTRAINT platform_api_tokens_token_hash_key UNIQUE (token_hash);


--
-- Name: platform_docs platform_docs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_docs
    ADD CONSTRAINT platform_docs_pkey PRIMARY KEY (id);


--
-- Name: platform_docs platform_docs_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_docs
    ADD CONSTRAINT platform_docs_slug_key UNIQUE (slug);


--
-- Name: platform_reviews platform_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_reviews
    ADD CONSTRAINT platform_reviews_pkey PRIMARY KEY (id);


--
-- Name: press_release_versions press_release_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.press_release_versions
    ADD CONSTRAINT press_release_versions_pkey PRIMARY KEY (id);


--
-- Name: press_release_versions press_release_versions_press_release_id_version_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.press_release_versions
    ADD CONSTRAINT press_release_versions_press_release_id_version_number_key UNIQUE (press_release_id, version_number);


--
-- Name: press_releases press_releases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.press_releases
    ADD CONSTRAINT press_releases_pkey PRIMARY KEY (id);


--
-- Name: review_comments review_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_comments
    ADD CONSTRAINT review_comments_pkey PRIMARY KEY (id);


--
-- Name: sd_company_records sd_company_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_company_records
    ADD CONSTRAINT sd_company_records_pkey PRIMARY KEY (id);


--
-- Name: sd_contact_pipeline sd_contact_pipeline_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_contact_pipeline
    ADD CONSTRAINT sd_contact_pipeline_pkey PRIMARY KEY (id);


--
-- Name: sd_contact_records sd_contact_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_contact_records
    ADD CONSTRAINT sd_contact_records_pkey PRIMARY KEY (id);


--
-- Name: sd_contact_scores sd_contact_scores_contact_id_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_contact_scores
    ADD CONSTRAINT sd_contact_scores_contact_id_event_id_key UNIQUE (contact_id, event_id);


--
-- Name: sd_contact_scores sd_contact_scores_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_contact_scores
    ADD CONSTRAINT sd_contact_scores_pkey PRIMARY KEY (id);


--
-- Name: sd_enrichment_audit sd_enrichment_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_enrichment_audit
    ADD CONSTRAINT sd_enrichment_audit_pkey PRIMARY KEY (id);


--
-- Name: sd_extractions sd_extractions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_extractions
    ADD CONSTRAINT sd_extractions_pkey PRIMARY KEY (id);


--
-- Name: sd_icp_searches sd_icp_searches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_icp_searches
    ADD CONSTRAINT sd_icp_searches_pkey PRIMARY KEY (id);


--
-- Name: sd_lookup_limits sd_lookup_limits_job_level_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_lookup_limits
    ADD CONSTRAINT sd_lookup_limits_job_level_key UNIQUE (job_level);


--
-- Name: sd_lookup_limits sd_lookup_limits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_lookup_limits
    ADD CONSTRAINT sd_lookup_limits_pkey PRIMARY KEY (id);


--
-- Name: sd_lookup_usage sd_lookup_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_lookup_usage
    ADD CONSTRAINT sd_lookup_usage_pkey PRIMARY KEY (id);


--
-- Name: sd_lookup_usage sd_lookup_usage_user_id_lookup_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_lookup_usage
    ADD CONSTRAINT sd_lookup_usage_user_id_lookup_date_key UNIQUE (user_id, lookup_date);


--
-- Name: sd_properties sd_properties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_properties
    ADD CONSTRAINT sd_properties_pkey PRIMARY KEY (id);


--
-- Name: sd_properties sd_properties_property_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_properties
    ADD CONSTRAINT sd_properties_property_key_key UNIQUE (property_key);


--
-- Name: sd_saved_audiences sd_saved_audiences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_saved_audiences
    ADD CONSTRAINT sd_saved_audiences_pkey PRIMARY KEY (id);


--
-- Name: sd_tool_status sd_tool_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_tool_status
    ADD CONSTRAINT sd_tool_status_pkey PRIMARY KEY (id);


--
-- Name: sd_tool_status sd_tool_status_tool_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_tool_status
    ADD CONSTRAINT sd_tool_status_tool_key_key UNIQUE (tool_key);


--
-- Name: session_lower_thirds session_lower_thirds_agenda_session_id_speaker_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_lower_thirds
    ADD CONSTRAINT session_lower_thirds_agenda_session_id_speaker_id_key UNIQUE (agenda_session_id, speaker_id);


--
-- Name: session_lower_thirds session_lower_thirds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_lower_thirds
    ADD CONSTRAINT session_lower_thirds_pkey PRIMARY KEY (id);


--
-- Name: session_thumbnail_changes session_thumbnail_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_thumbnail_changes
    ADD CONSTRAINT session_thumbnail_changes_pkey PRIMARY KEY (id);


--
-- Name: session_thumbnails session_thumbnails_agenda_session_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_thumbnails
    ADD CONSTRAINT session_thumbnails_agenda_session_id_key UNIQUE (agenda_session_id);


--
-- Name: session_thumbnails session_thumbnails_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_thumbnails
    ADD CONSTRAINT session_thumbnails_pkey PRIMARY KEY (id);


--
-- Name: session_video_approval_recipients session_video_approval_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_approval_recipients
    ADD CONSTRAINT session_video_approval_recipients_pkey PRIMARY KEY (id);


--
-- Name: session_video_approval_recipients session_video_approval_recipients_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_approval_recipients
    ADD CONSTRAINT session_video_approval_recipients_token_key UNIQUE (token);


--
-- Name: session_video_approval_rounds session_video_approval_rounds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_approval_rounds
    ADD CONSTRAINT session_video_approval_rounds_pkey PRIMARY KEY (id);


--
-- Name: session_video_cues session_video_cues_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_cues
    ADD CONSTRAINT session_video_cues_pkey PRIMARY KEY (id);


--
-- Name: session_video_playlist_map session_video_playlist_map_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_playlist_map
    ADD CONSTRAINT session_video_playlist_map_pkey PRIMARY KEY (event_id, group_key);


--
-- Name: session_video_session_playlist session_video_session_playlist_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_session_playlist
    ADD CONSTRAINT session_video_session_playlist_pkey PRIMARY KEY (agenda_session_id);


--
-- Name: session_video_settings session_video_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_settings
    ADD CONSTRAINT session_video_settings_pkey PRIMARY KEY (event_id);


--
-- Name: session_video_shorts session_video_shorts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_shorts
    ADD CONSTRAINT session_video_shorts_pkey PRIMARY KEY (id);


--
-- Name: session_video_text session_video_text_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_text
    ADD CONSTRAINT session_video_text_pkey PRIMARY KEY (session_video_id);


--
-- Name: session_video_transcripts session_video_transcripts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_transcripts
    ADD CONSTRAINT session_video_transcripts_pkey PRIMARY KEY (session_video_id);


--
-- Name: session_video_youtube_links session_video_youtube_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_youtube_links
    ADD CONSTRAINT session_video_youtube_links_pkey PRIMARY KEY (agenda_session_id);


--
-- Name: session_videos session_videos_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_videos
    ADD CONSTRAINT session_videos_pkey PRIMARY KEY (id);


--
-- Name: short_approval_answers short_approval_answers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_answers
    ADD CONSTRAINT short_approval_answers_pkey PRIMARY KEY (recipient_id, short_id);


--
-- Name: short_approval_items short_approval_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_items
    ADD CONSTRAINT short_approval_items_pkey PRIMARY KEY (round_id, short_id);


--
-- Name: short_approval_recipients short_approval_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_recipients
    ADD CONSTRAINT short_approval_recipients_pkey PRIMARY KEY (id);


--
-- Name: short_approval_recipients short_approval_recipients_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_recipients
    ADD CONSTRAINT short_approval_recipients_token_key UNIQUE (token);


--
-- Name: short_approval_rounds short_approval_rounds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_rounds
    ADD CONSTRAINT short_approval_rounds_pkey PRIMARY KEY (id);


--
-- Name: short_jobs short_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_jobs
    ADD CONSTRAINT short_jobs_pkey PRIMARY KEY (id);


--
-- Name: short_publications short_publications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_publications
    ADD CONSTRAINT short_publications_pkey PRIMARY KEY (id);


--
-- Name: site_connections site_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_connections
    ADD CONSTRAINT site_connections_pkey PRIMARY KEY (id);


--
-- Name: site_connections site_connections_site_id_provider_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_connections
    ADD CONSTRAINT site_connections_site_id_provider_key UNIQUE (site_id, provider);


--
-- Name: site_directory_listings site_directory_listings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_directory_listings
    ADD CONSTRAINT site_directory_listings_pkey PRIMARY KEY (id);


--
-- Name: site_health_checks site_health_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_health_checks
    ADD CONSTRAINT site_health_checks_pkey PRIMARY KEY (id);


--
-- Name: site_templates site_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_templates
    ADD CONSTRAINT site_templates_pkey PRIMARY KEY (id);


--
-- Name: speaker_additional_contacts speaker_additional_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_additional_contacts
    ADD CONSTRAINT speaker_additional_contacts_pkey PRIMARY KEY (id);


--
-- Name: speaker_communication_requests speaker_communication_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_communication_requests
    ADD CONSTRAINT speaker_communication_requests_pkey PRIMARY KEY (id);


--
-- Name: speaker_communication_requests speaker_communication_requests_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_communication_requests
    ADD CONSTRAINT speaker_communication_requests_token_key UNIQUE (token);


--
-- Name: speaker_email_batches speaker_email_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_batches
    ADD CONSTRAINT speaker_email_batches_pkey PRIMARY KEY (id);


--
-- Name: speaker_email_drafts speaker_email_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_drafts
    ADD CONSTRAINT speaker_email_drafts_pkey PRIMARY KEY (id);


--
-- Name: speaker_email_sends speaker_email_sends_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_sends
    ADD CONSTRAINT speaker_email_sends_pkey PRIMARY KEY (id);


--
-- Name: speaker_email_threads speaker_email_threads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_threads
    ADD CONSTRAINT speaker_email_threads_pkey PRIMARY KEY (id);


--
-- Name: speaker_email_threads speaker_email_threads_speaker_id_sender_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_threads
    ADD CONSTRAINT speaker_email_threads_speaker_id_sender_email_key UNIQUE (speaker_id, sender_email);


--
-- Name: speaker_konfhub_registration_jobs speaker_konfhub_registration_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_konfhub_registration_jobs
    ADD CONSTRAINT speaker_konfhub_registration_jobs_pkey PRIMARY KEY (id);


--
-- Name: speaker_konfhub_roles speaker_konfhub_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_konfhub_roles
    ADD CONSTRAINT speaker_konfhub_roles_pkey PRIMARY KEY (id);


--
-- Name: speaker_konfhub_roles speaker_konfhub_roles_speaker_id_tag_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_konfhub_roles
    ADD CONSTRAINT speaker_konfhub_roles_speaker_id_tag_id_key UNIQUE (speaker_id, tag_id);


--
-- Name: speaker_lifecycle_changes speaker_lifecycle_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_lifecycle_changes
    ADD CONSTRAINT speaker_lifecycle_changes_pkey PRIMARY KEY (id);


--
-- Name: speaker_photo_clean_jobs speaker_photo_clean_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_photo_clean_jobs
    ADD CONSTRAINT speaker_photo_clean_jobs_pkey PRIMARY KEY (id);


--
-- Name: speaker_proposal_approvers speaker_proposal_approvers_event_id_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_approvers
    ADD CONSTRAINT speaker_proposal_approvers_event_id_email_key UNIQUE (event_id, email);


--
-- Name: speaker_proposal_approvers speaker_proposal_approvers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_approvers
    ADD CONSTRAINT speaker_proposal_approvers_pkey PRIMARY KEY (id);


--
-- Name: speaker_proposal_batches speaker_proposal_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_batches
    ADD CONSTRAINT speaker_proposal_batches_pkey PRIMARY KEY (id);


--
-- Name: speaker_proposal_candidates speaker_proposal_candidates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_candidates
    ADD CONSTRAINT speaker_proposal_candidates_pkey PRIMARY KEY (id);


--
-- Name: speaker_proposal_comments speaker_proposal_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_comments
    ADD CONSTRAINT speaker_proposal_comments_pkey PRIMARY KEY (id);


--
-- Name: speaker_proposal_decisions speaker_proposal_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_decisions
    ADD CONSTRAINT speaker_proposal_decisions_pkey PRIMARY KEY (candidate_id);


--
-- Name: speaker_proposal_reviewers speaker_proposal_reviewers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_reviewers
    ADD CONSTRAINT speaker_proposal_reviewers_pkey PRIMARY KEY (id);


--
-- Name: speaker_proposal_reviewers speaker_proposal_reviewers_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_reviewers
    ADD CONSTRAINT speaker_proposal_reviewers_token_key UNIQUE (token);


--
-- Name: speaker_proposal_tracks speaker_proposal_tracks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_tracks
    ADD CONSTRAINT speaker_proposal_tracks_pkey PRIMARY KEY (id);


--
-- Name: speaker_sensitive_documents speaker_sensitive_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_sensitive_documents
    ADD CONSTRAINT speaker_sensitive_documents_pkey PRIMARY KEY (id);


--
-- Name: speaker_travel_log speaker_travel_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_travel_log
    ADD CONSTRAINT speaker_travel_log_pkey PRIMARY KEY (id);


--
-- Name: speaker_travel speaker_travel_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_travel
    ADD CONSTRAINT speaker_travel_pkey PRIMARY KEY (id);


--
-- Name: speaker_travel speaker_travel_speaker_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_travel
    ADD CONSTRAINT speaker_travel_speaker_id_key UNIQUE (speaker_id);


--
-- Name: speaker_travel speaker_travel_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_travel
    ADD CONSTRAINT speaker_travel_token_key UNIQUE (token);


--
-- Name: staff_assets staff_assets_asset_tag_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_assets
    ADD CONSTRAINT staff_assets_asset_tag_key UNIQUE (asset_tag);


--
-- Name: staff_assets staff_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_assets
    ADD CONSTRAINT staff_assets_pkey PRIMARY KEY (id);


--
-- Name: staff_attendance staff_attendance_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_attendance
    ADD CONSTRAINT staff_attendance_pkey PRIMARY KEY (id);


--
-- Name: staff_attendance staff_attendance_staff_id_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_attendance
    ADD CONSTRAINT staff_attendance_staff_id_date_key UNIQUE (staff_id, date);


--
-- Name: staff_contracts staff_contracts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_contracts
    ADD CONSTRAINT staff_contracts_pkey PRIMARY KEY (id);


--
-- Name: staff_employment_history staff_employment_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_employment_history
    ADD CONSTRAINT staff_employment_history_pkey PRIMARY KEY (id);


--
-- Name: staff_hr_documents staff_hr_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_hr_documents
    ADD CONSTRAINT staff_hr_documents_pkey PRIMARY KEY (id);


--
-- Name: staff_leave_balances staff_leave_balances_hrms_balance_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_balances
    ADD CONSTRAINT staff_leave_balances_hrms_balance_id_key UNIQUE (hrms_balance_id);


--
-- Name: staff_leave_balances staff_leave_balances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_balances
    ADD CONSTRAINT staff_leave_balances_pkey PRIMARY KEY (id);


--
-- Name: staff_leave_balances staff_leave_balances_staff_id_leave_type_id_year_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_balances
    ADD CONSTRAINT staff_leave_balances_staff_id_leave_type_id_year_key UNIQUE (staff_id, leave_type_id, year);


--
-- Name: staff_leave_requests staff_leave_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_requests
    ADD CONSTRAINT staff_leave_requests_pkey PRIMARY KEY (id);


--
-- Name: staff_members staff_members_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_members
    ADD CONSTRAINT staff_members_email_key UNIQUE (email);


--
-- Name: staff_members staff_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_members
    ADD CONSTRAINT staff_members_pkey PRIMARY KEY (id);


--
-- Name: staff_offboarding staff_offboarding_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_offboarding
    ADD CONSTRAINT staff_offboarding_pkey PRIMARY KEY (id);


--
-- Name: staff_offboarding staff_offboarding_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_offboarding
    ADD CONSTRAINT staff_offboarding_staff_id_key UNIQUE (staff_id);


--
-- Name: staff_offboarding_tasks staff_offboarding_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_offboarding_tasks
    ADD CONSTRAINT staff_offboarding_tasks_pkey PRIMARY KEY (id);


--
-- Name: staff_onboarding staff_onboarding_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding
    ADD CONSTRAINT staff_onboarding_pkey PRIMARY KEY (id);


--
-- Name: staff_onboarding staff_onboarding_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding
    ADD CONSTRAINT staff_onboarding_staff_id_key UNIQUE (staff_id);


--
-- Name: staff_onboarding_tasks staff_onboarding_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding_tasks
    ADD CONSTRAINT staff_onboarding_tasks_pkey PRIMARY KEY (id);


--
-- Name: staff_task_profiles staff_task_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_task_profiles
    ADD CONSTRAINT staff_task_profiles_pkey PRIMARY KEY (id);


--
-- Name: staff_task_profiles staff_task_profiles_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_task_profiles
    ADD CONSTRAINT staff_task_profiles_staff_id_key UNIQUE (staff_id);


--
-- Name: staff_timesheets staff_timesheets_hrms_entry_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_hrms_entry_id_key UNIQUE (hrms_entry_id);


--
-- Name: staff_timesheets staff_timesheets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_pkey PRIMARY KEY (id);


--
-- Name: stakeholder_announcement_sends stakeholder_announcement_sends_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcement_sends
    ADD CONSTRAINT stakeholder_announcement_sends_pkey PRIMARY KEY (id);


--
-- Name: stakeholder_announcements stakeholder_announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_pkey PRIMARY KEY (id);


--
-- Name: stakeholder_form_submissions stakeholder_form_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_form_submissions
    ADD CONSTRAINT stakeholder_form_submissions_pkey PRIMARY KEY (id);


--
-- Name: stakeholder_invites stakeholder_invites_invite_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_invites
    ADD CONSTRAINT stakeholder_invites_invite_token_key UNIQUE (invite_token);


--
-- Name: stakeholder_invites stakeholder_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_invites
    ADD CONSTRAINT stakeholder_invites_pkey PRIMARY KEY (id);


--
-- Name: style_note_changes style_note_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.style_note_changes
    ADD CONSTRAINT style_note_changes_pkey PRIMARY KEY (id);


--
-- Name: style_notes style_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.style_notes
    ADD CONSTRAINT style_notes_pkey PRIMARY KEY (id);


--
-- Name: task_manager_task_types task_manager_task_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_task_types
    ADD CONSTRAINT task_manager_task_types_pkey PRIMARY KEY (id);


--
-- Name: task_manager_tasks task_manager_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_tasks
    ADD CONSTRAINT task_manager_tasks_pkey PRIMARY KEY (id);


--
-- Name: task_manager_time_logs task_manager_time_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_time_logs
    ADD CONSTRAINT task_manager_time_logs_pkey PRIMARY KEY (id);


--
-- Name: template_placeholder_defaults template_placeholder_defaults_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.template_placeholder_defaults
    ADD CONSTRAINT template_placeholder_defaults_pkey PRIMARY KEY (stakeholder_type);


--
-- Name: training_certificates training_certificates_certificate_no_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_certificates
    ADD CONSTRAINT training_certificates_certificate_no_key UNIQUE (certificate_no);


--
-- Name: training_certificates training_certificates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_certificates
    ADD CONSTRAINT training_certificates_pkey PRIMARY KEY (id);


--
-- Name: training_certificates training_certificates_staff_id_course_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_certificates
    ADD CONSTRAINT training_certificates_staff_id_course_id_key UNIQUE (staff_id, course_id);


--
-- Name: umbrella_access_assignments umbrella_access_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.umbrella_access_assignments
    ADD CONSTRAINT umbrella_access_assignments_pkey PRIMARY KEY (id);


--
-- Name: umbrella_access_assignments umbrella_access_assignments_umbrella_id_staff_id_role_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.umbrella_access_assignments
    ADD CONSTRAINT umbrella_access_assignments_umbrella_id_staff_id_role_id_key UNIQUE (umbrella_id, staff_id, role_id);


--
-- Name: validation_rule_changes validation_rule_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.validation_rule_changes
    ADD CONSTRAINT validation_rule_changes_pkey PRIMARY KEY (id);


--
-- Name: vendor_contacts vendor_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_contacts
    ADD CONSTRAINT vendor_contacts_pkey PRIMARY KEY (id);


--
-- Name: vendor_payments vendor_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_payments
    ADD CONSTRAINT vendor_payments_pkey PRIMARY KEY (id);


--
-- Name: video_jobs video_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_jobs
    ADD CONSTRAINT video_jobs_pkey PRIMARY KEY (id);


--
-- Name: website_admin_approvers website_admin_approvers_event_id_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_approvers
    ADD CONSTRAINT website_admin_approvers_event_id_staff_id_key UNIQUE (event_id, staff_id);


--
-- Name: website_admin_approvers website_admin_approvers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_approvers
    ADD CONSTRAINT website_admin_approvers_pkey PRIMARY KEY (id);


--
-- Name: website_admin_audit website_admin_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_audit
    ADD CONSTRAINT website_admin_audit_pkey PRIMARY KEY (id);


--
-- Name: website_admin_recipients website_admin_recipients_event_id_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_recipients
    ADD CONSTRAINT website_admin_recipients_event_id_staff_id_key UNIQUE (event_id, staff_id);


--
-- Name: website_admin_recipients website_admin_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_recipients
    ADD CONSTRAINT website_admin_recipients_pkey PRIMARY KEY (id);


--
-- Name: website_content_state website_content_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_content_state
    ADD CONSTRAINT website_content_state_pkey PRIMARY KEY (event_id, path);


--
-- Name: website_versions website_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_versions
    ADD CONSTRAINT website_versions_pkey PRIMARY KEY (id);


--
-- Name: weekly_leaderboard_snapshots weekly_leaderboard_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_leaderboard_snapshots
    ADD CONSTRAINT weekly_leaderboard_snapshots_pkey PRIMARY KEY (week_start, staff_id);


--
-- Name: youtube_connections youtube_connections_channel_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.youtube_connections
    ADD CONSTRAINT youtube_connections_channel_id_key UNIQUE (channel_id);


--
-- Name: youtube_connections youtube_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.youtube_connections
    ADD CONSTRAINT youtube_connections_pkey PRIMARY KEY (id);


--
-- Name: app_candidate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX app_candidate_idx ON public.candidate_applications USING btree (candidate_id);


--
-- Name: app_requisition_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX app_requisition_idx ON public.candidate_applications USING btree (requisition_id);


--
-- Name: app_stage_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX app_stage_idx ON public.candidate_applications USING btree (stage);


--
-- Name: brand_fonts_family_name_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX brand_fonts_family_name_lower_idx ON public.brand_fonts USING btree (lower(family_name));


--
-- Name: build_log_enriched_committed_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX build_log_enriched_committed_idx ON public.build_log_enriched USING btree (committed_at DESC);


--
-- Name: build_log_enriched_sha_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX build_log_enriched_sha_idx ON public.build_log_enriched USING btree (commit_sha);


--
-- Name: candidates_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX candidates_email_idx ON public.candidates USING btree (lower(email));


--
-- Name: candidates_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX candidates_name_idx ON public.candidates USING btree (full_name);


--
-- Name: commercial_approvals_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commercial_approvals_event_idx ON public.commercial_approvals USING btree (event_id);


--
-- Name: commercial_approvals_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commercial_approvals_status_idx ON public.commercial_approvals USING btree (overall_status);


--
-- Name: commercial_inventory_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commercial_inventory_event_idx ON public.commercial_inventory USING btree (event_id);


--
-- Name: commercial_scenarios_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX commercial_scenarios_event_idx ON public.commercial_scenarios USING btree (event_id);


--
-- Name: content_analytics_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_analytics_date_idx ON public.content_post_analytics USING btree (fetched_at);


--
-- Name: content_analytics_post_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX content_analytics_post_idx ON public.content_post_analytics USING btree (post_id);


--
-- Name: copy_library_changes_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX copy_library_changes_owner ON public.copy_library_changes USING btree (owner, changed_at DESC);


--
-- Name: copy_library_items_event_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX copy_library_items_event_key ON public.copy_library_items USING btree (event_id, asset_key, variant_length, variant_phase) WHERE (event_id IS NOT NULL);


--
-- Name: copy_library_items_org_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX copy_library_items_org_key ON public.copy_library_items USING btree (org_scope, asset_key, variant_length, variant_phase) WHERE (org_scope IS NOT NULL);


--
-- Name: copy_library_items_umbrella_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX copy_library_items_umbrella_key ON public.copy_library_items USING btree (umbrella_id, asset_key, variant_length, variant_phase) WHERE (umbrella_id IS NOT NULL);


--
-- Name: copy_library_usages_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX copy_library_usages_item ON public.copy_library_usages USING btree (item_id);


--
-- Name: course_assignments_course_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX course_assignments_course_idx ON public.course_assignments USING btree (course_id);


--
-- Name: course_assignments_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX course_assignments_staff_idx ON public.course_assignments USING btree (staff_id);


--
-- Name: course_assignments_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX course_assignments_status_idx ON public.course_assignments USING btree (status);


--
-- Name: crm_companies_domain_unique_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX crm_companies_domain_unique_idx ON public.crm_companies USING btree (lower(domain)) WHERE (domain IS NOT NULL);


--
-- Name: crm_contacts_email_unique_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX crm_contacts_email_unique_idx ON public.crm_contacts USING btree (lower(email)) WHERE (email IS NOT NULL);


--
-- Name: email_app_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_app_idx ON public.candidate_emails USING btree (application_id);


--
-- Name: employment_history_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX employment_history_date_idx ON public.staff_employment_history USING btree (created_at);


--
-- Name: employment_history_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX employment_history_staff_idx ON public.staff_employment_history USING btree (staff_id);


--
-- Name: event_agenda_deleted_sessions_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_agenda_deleted_sessions_event_idx ON public.event_agenda_deleted_sessions USING btree (event_id, deleted_at DESC);


--
-- Name: event_briefs_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_briefs_event_idx ON public.event_briefs USING btree (event_id);


--
-- Name: event_budget_alloc_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_budget_alloc_idx ON public.event_budget_allocations USING btree (event_id);


--
-- Name: event_checklist_workstream_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_checklist_workstream_idx ON public.event_checklist USING btree (workstream);


--
-- Name: event_deals_event_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_deals_event_id_idx ON public.event_deals USING btree (event_id);


--
-- Name: event_deals_inventory_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_deals_inventory_idx ON public.event_deals USING btree (inventory_item_id);


--
-- Name: event_deals_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_deals_status_idx ON public.event_deals USING btree (event_id, status);


--
-- Name: event_delegates_event_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_delegates_event_id_idx ON public.event_delegates USING btree (event_id);


--
-- Name: event_delegates_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_delegates_status_idx ON public.event_delegates USING btree (event_id, status);


--
-- Name: event_expenses_approval_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_expenses_approval_idx ON public.event_expenses USING btree (approval_status);


--
-- Name: event_expenses_event_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_expenses_event_id_idx ON public.event_expenses USING btree (event_id);


--
-- Name: event_expenses_payment_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_expenses_payment_idx ON public.event_expenses USING btree (payment_status);


--
-- Name: event_messaging_docs_live_per_role_event; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_messaging_docs_live_per_role_event ON public.event_messaging_docs USING btree (event_id, role) WHERE ((status = 'live'::text) AND (event_id IS NOT NULL));


--
-- Name: event_messaging_docs_live_per_role_org; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_messaging_docs_live_per_role_org ON public.event_messaging_docs USING btree (org_scope, role) WHERE ((status = 'live'::text) AND (org_scope IS NOT NULL));


--
-- Name: event_messaging_docs_live_per_role_umbrella; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_messaging_docs_live_per_role_umbrella ON public.event_messaging_docs USING btree (umbrella_id, role) WHERE ((status = 'live'::text) AND (umbrella_id IS NOT NULL));


--
-- Name: event_rule_overrides_event_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_rule_overrides_event_key ON public.event_rule_overrides USING btree (event_id, rule_key) WHERE (event_id IS NOT NULL);


--
-- Name: event_rule_overrides_umbrella_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_rule_overrides_umbrella_key ON public.event_rule_overrides USING btree (umbrella_id, rule_key) WHERE (umbrella_id IS NOT NULL);


--
-- Name: event_screen_links_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_screen_links_event_idx ON public.event_screen_links USING btree (event_id);


--
-- Name: event_screen_sessions_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_screen_sessions_event_idx ON public.event_screen_sessions USING btree (event_id);


--
-- Name: event_showcall_cues_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_showcall_cues_event ON public.event_showcall_cues USING btree (event_id, track_id);


--
-- Name: event_showcall_cues_session_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_showcall_cues_session_kind ON public.event_showcall_cues USING btree (session_id, kind);


--
-- Name: event_task_templates_dept_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_task_templates_dept_idx ON public.event_task_templates USING btree (department);


--
-- Name: event_validation_rules_event_rule_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_validation_rules_event_rule_key ON public.event_validation_rules USING btree (event_id, rule_key) WHERE (event_id IS NOT NULL);


--
-- Name: event_validation_rules_org_rule_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_validation_rules_org_rule_key ON public.event_validation_rules USING btree (org_scope, rule_key) WHERE (org_scope IS NOT NULL);


--
-- Name: event_validation_rules_umbrella_rule_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX event_validation_rules_umbrella_rule_key ON public.event_validation_rules USING btree (umbrella_id, rule_key) WHERE (umbrella_id IS NOT NULL);


--
-- Name: event_websites_custom_domain_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX event_websites_custom_domain_idx ON public.event_websites USING btree (custom_domain) WHERE (custom_domain IS NOT NULL);


--
-- Name: events_bu_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_bu_idx ON public.events USING btree (business_unit);


--
-- Name: events_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_date_idx ON public.events USING btree (event_date);


--
-- Name: events_region_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_region_idx ON public.events USING btree (region);


--
-- Name: events_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX events_status_idx ON public.events USING btree (status);


--
-- Name: expense_claims_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expense_claims_date_idx ON public.expense_claims USING btree (expense_date);


--
-- Name: expense_claims_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expense_claims_event_idx ON public.expense_claims USING btree (event_id);


--
-- Name: expense_claims_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expense_claims_staff_idx ON public.expense_claims USING btree (staff_id);


--
-- Name: expense_claims_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX expense_claims_status_idx ON public.expense_claims USING btree (status);


--
-- Name: finance_cost_config_month_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX finance_cost_config_month_idx ON public.finance_cost_config USING btree (period_month);


--
-- Name: finance_work_logs_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX finance_work_logs_date_idx ON public.finance_work_logs USING btree (log_date);


--
-- Name: finance_work_logs_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX finance_work_logs_event_idx ON public.finance_work_logs USING btree (event_id);


--
-- Name: finance_work_logs_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX finance_work_logs_staff_idx ON public.finance_work_logs USING btree (staff_id);


--
-- Name: fp_audit_actor_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_audit_actor_idx ON public.fp_audit_log USING btree (actor_id, created_at);


--
-- Name: fp_audit_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_audit_request_idx ON public.fp_audit_log USING btree (request_id, created_at);


--
-- Name: fp_audit_time_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_audit_time_idx ON public.fp_audit_log USING btree (created_at DESC);


--
-- Name: fp_comments_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_comments_request_idx ON public.fp_comments USING btree (request_id, created_at);


--
-- Name: fp_documents_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_documents_request_idx ON public.fp_documents USING btree (request_id);


--
-- Name: fp_requests_by_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_requests_by_idx ON public.fp_requests USING btree (requested_by);


--
-- Name: fp_requests_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_requests_due_idx ON public.fp_requests USING btree (due_date);


--
-- Name: fp_requests_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_requests_event_idx ON public.fp_requests USING btree (event_id);


--
-- Name: fp_requests_office_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_requests_office_idx ON public.fp_requests USING btree (finance_office);


--
-- Name: fp_requests_one_renewal_per_date; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX fp_requests_one_renewal_per_date ON public.fp_requests USING btree (subscription_id, due_date) WHERE (kind = 'subscription_renewal'::text);


--
-- Name: fp_requests_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_requests_status_idx ON public.fp_requests USING btree (status);


--
-- Name: fp_requests_sub_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_requests_sub_idx ON public.fp_requests USING btree (subscription_id);


--
-- Name: fp_requests_waiting_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_requests_waiting_idx ON public.fp_requests USING btree (waiting_on_id) WHERE (waiting_on_id IS NOT NULL);


--
-- Name: fp_role_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_role_staff_idx ON public.fp_role_assignments USING btree (staff_id) WHERE active;


--
-- Name: fp_role_unique_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX fp_role_unique_active ON public.fp_role_assignments USING btree (staff_id, role, COALESCE(office_code, ''::text)) WHERE active;


--
-- Name: fp_steps_request_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX fp_steps_request_idx ON public.fp_approval_steps USING btree (request_id, created_at);


--
-- Name: hr_alerts_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hr_alerts_due_idx ON public.hr_alerts USING btree (due_date) WHERE (due_date IS NOT NULL);


--
-- Name: hr_alerts_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hr_alerts_staff_idx ON public.hr_alerts USING btree (staff_id);


--
-- Name: hr_alerts_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hr_alerts_status_idx ON public.hr_alerts USING btree (status);


--
-- Name: hr_cost_config_month_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hr_cost_config_month_idx ON public.hr_cost_config USING btree (period_month);


--
-- Name: hr_work_logs_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hr_work_logs_date_idx ON public.hr_work_logs USING btree (log_date);


--
-- Name: hr_work_logs_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hr_work_logs_event_idx ON public.hr_work_logs USING btree (event_id);


--
-- Name: hr_work_logs_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hr_work_logs_staff_idx ON public.hr_work_logs USING btree (staff_id);


--
-- Name: hubspot_webhook_errors_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hubspot_webhook_errors_created_idx ON public.hubspot_webhook_errors USING btree (created_at DESC);


--
-- Name: idx_access_requests_expiring; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_access_requests_expiring ON public.access_requests USING btree (granted_until) WHERE ((status = 'granted'::text) AND (granted_until IS NOT NULL));


--
-- Name: idx_access_requests_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_access_requests_staff ON public.access_requests USING btree (staff_id, requested_at DESC);


--
-- Name: idx_access_requests_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_access_requests_status ON public.access_requests USING btree (status, requested_at DESC);


--
-- Name: idx_access_role_permissions_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_access_role_permissions_role ON public.access_role_permissions USING btree (role_id);


--
-- Name: idx_access_roles_catalog_event_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_access_roles_catalog_event_slug ON public.access_roles_catalog USING btree (slug, event_id) WHERE (event_id IS NOT NULL);


--
-- Name: idx_access_roles_catalog_global_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_access_roles_catalog_global_slug ON public.access_roles_catalog USING btree (slug) WHERE (event_id IS NULL);


--
-- Name: idx_active_drafts_shared; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_active_drafts_shared ON public.active_drafts USING btree (event_id, tool_key, last_updated DESC) WHERE (shared_with_team = true);


--
-- Name: idx_active_drafts_user_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_active_drafts_user_recent ON public.active_drafts USING btree (user_id, last_updated DESC);


--
-- Name: idx_active_sessions_last_seen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_active_sessions_last_seen ON public.active_sessions USING btree (last_seen_at DESC);


--
-- Name: idx_active_sessions_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_active_sessions_staff ON public.active_sessions USING btree (staff_id);


--
-- Name: idx_announcement_sends_announcement; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_announcement_sends_announcement ON public.stakeholder_announcement_sends USING btree (announcement_id);


--
-- Name: idx_announcements_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_announcements_event ON public.stakeholder_announcements USING btree (event_id, status);


--
-- Name: idx_announcements_sched; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_announcements_sched ON public.stakeholder_announcements USING btree (scheduled_for) WHERE (scheduled_for IS NOT NULL);


--
-- Name: idx_approvals_announcement; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_approvals_announcement ON public.announcement_approvals USING btree (announcement_id);


--
-- Name: idx_approvals_approver; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_approvals_approver ON public.announcement_approvals USING btree (approver_id, status);


--
-- Name: idx_badge_approval_contacts_event; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_badge_approval_contacts_event ON public.badge_approval_contacts USING btree (event_id, lower(email)) WHERE (event_id IS NOT NULL);


--
-- Name: idx_badge_approval_contacts_umbrella; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_badge_approval_contacts_umbrella ON public.badge_approval_contacts USING btree (umbrella_id, lower(email)) WHERE (umbrella_id IS NOT NULL);


--
-- Name: idx_badge_approval_recipients_round; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_badge_approval_recipients_round ON public.badge_approval_recipients USING btree (round_id);


--
-- Name: idx_badge_approval_rounds_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_badge_approval_rounds_batch ON public.badge_approval_rounds USING btree (batch_id, sent_at DESC);


--
-- Name: idx_badge_approval_rounds_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_badge_approval_rounds_one_pending ON public.badge_approval_rounds USING btree (batch_id) WHERE (status = 'pending'::text);


--
-- Name: idx_badge_batch_items_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_badge_batch_items_batch ON public.badge_batch_items USING btree (batch_id, "position");


--
-- Name: idx_badge_batches_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_badge_batches_event ON public.badge_batches USING btree (event_id, created_at DESC);


--
-- Name: idx_badge_dispatches_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_badge_dispatches_batch ON public.badge_print_dispatches USING btree (batch_id, requested_at DESC);


--
-- Name: idx_badge_dispatches_one_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_badge_dispatches_one_active ON public.badge_print_dispatches USING btree (batch_id) WHERE (status = ANY (ARRAY['requested'::text, 'sent'::text, 'downloaded'::text]));


--
-- Name: idx_badge_dispatches_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_badge_dispatches_vendor ON public.badge_print_dispatches USING btree (vendor_id, status);


--
-- Name: idx_badge_jobs_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_badge_jobs_batch ON public.badge_jobs USING btree (batch_id, created_at DESC);


--
-- Name: idx_bd_workspace_members_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bd_workspace_members_staff ON public.bd_workspace_members USING btree (staff_id);


--
-- Name: idx_bd_workspace_members_ws; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bd_workspace_members_ws ON public.bd_workspace_members USING btree (workspace_id);


--
-- Name: idx_bespoke_delegates_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bespoke_delegates_project ON public.bespoke_delegates USING btree (project_id);


--
-- Name: idx_bespoke_tasks_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_bespoke_tasks_project ON public.bespoke_tasks USING btree (project_id);


--
-- Name: idx_brq_files_req; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brq_files_req ON public.build_request_files USING btree (request_id);


--
-- Name: idx_brq_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brq_project ON public.build_requests USING btree (project_id);


--
-- Name: idx_brq_replies_req; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brq_replies_req ON public.build_request_replies USING btree (request_id);


--
-- Name: idx_brq_submitted_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_brq_submitted_by ON public.build_requests USING btree (submitted_by);


--
-- Name: idx_client_approval_cc_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_client_approval_cc_parent ON public.announcement_client_approval_cc USING btree (parent_approval_id);


--
-- Name: idx_client_approval_contacts_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_client_approval_contacts_event ON public.event_client_approval_contacts USING btree (event_id);


--
-- Name: idx_client_approval_contacts_one_primary; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_client_approval_contacts_one_primary ON public.event_client_approval_contacts USING btree (event_id) WHERE is_primary;


--
-- Name: idx_company_figure_history_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_company_figure_history_key ON public.company_figure_history USING btree (figure_key, changed_at DESC);


--
-- Name: idx_content_campaigns_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_campaigns_event_id ON public.content_campaigns USING btree (event_id);


--
-- Name: idx_content_campaigns_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_campaigns_status ON public.content_campaigns USING btree (status);


--
-- Name: idx_content_guideline_tokens_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_guideline_tokens_event_id ON public.content_guideline_tokens USING btree (event_id);


--
-- Name: idx_content_posts_campaign_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_posts_campaign_id ON public.content_posts USING btree (campaign_id);


--
-- Name: idx_content_posts_scheduled_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_posts_scheduled_date ON public.content_posts USING btree (scheduled_date);


--
-- Name: idx_content_posts_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_posts_status ON public.content_posts USING btree (status);


--
-- Name: idx_content_research_messages_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_research_messages_session ON public.content_research_messages USING btree (session_id);


--
-- Name: idx_content_research_sessions_item; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_content_research_sessions_item ON public.content_research_sessions USING btree (item_id);


--
-- Name: idx_corporate_brand_assets_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_corporate_brand_assets_category ON public.corporate_brand_assets USING btree (category, display_order);


--
-- Name: idx_corporate_brand_assets_template_slot; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_corporate_brand_assets_template_slot ON public.corporate_brand_assets USING btree (subcategory) WHERE (category = 'template'::text);


--
-- Name: idx_corporate_brand_guidelines_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_corporate_brand_guidelines_status ON public.corporate_brand_guidelines USING btree (status);


--
-- Name: idx_creative_render_jobs_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_creative_render_jobs_pending ON public.creative_render_jobs USING btree (status, created_at) WHERE (status = 'pending'::text);


--
-- Name: idx_crm_contact_dne_log_contact; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_crm_contact_dne_log_contact ON public.crm_contact_dne_log USING btree (contact_id, changed_at DESC);


--
-- Name: idx_crm_contacts_dne; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_crm_contacts_dne ON public.crm_contacts USING btree (do_not_email) WHERE do_not_email;


--
-- Name: idx_doc_clarifications_doc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_doc_clarifications_doc ON public.event_messaging_doc_clarifications USING btree (doc_id, round);


--
-- Name: idx_docuhub_audit_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_docuhub_audit_actor ON public.docuhub_audit_log USING btree (actor_id);


--
-- Name: idx_docuhub_audit_document; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_docuhub_audit_document ON public.docuhub_audit_log USING btree (document_id);


--
-- Name: idx_docuhub_documents_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_docuhub_documents_active ON public.docuhub_documents USING btree (is_active);


--
-- Name: idx_docuhub_documents_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_docuhub_documents_event ON public.docuhub_documents USING btree (event_id) WHERE (event_id IS NOT NULL);


--
-- Name: idx_docuhub_documents_expiry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_docuhub_documents_expiry ON public.docuhub_documents USING btree (link_expires_at) WHERE (link_expires_at IS NOT NULL);


--
-- Name: idx_docuhub_documents_series; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_docuhub_documents_series ON public.docuhub_documents USING btree (series) WHERE (series IS NOT NULL);


--
-- Name: idx_docuhub_documents_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_docuhub_documents_type ON public.docuhub_documents USING btree (doc_type_id);


--
-- Name: idx_docuhub_documents_uploader; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_docuhub_documents_uploader ON public.docuhub_documents USING btree (uploaded_by);


--
-- Name: idx_documents_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_documents_category ON public.documents USING btree (doc_category);


--
-- Name: idx_documents_group_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_documents_group_id ON public.documents USING btree (document_group_id) WHERE (document_group_id IS NOT NULL);


--
-- Name: idx_documents_is_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_documents_is_active ON public.documents USING btree (is_active);


--
-- Name: idx_documents_layer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_documents_layer ON public.documents USING btree (layer);


--
-- Name: idx_documents_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_documents_status ON public.documents USING btree (status);


--
-- Name: idx_documents_superseded; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_documents_superseded ON public.documents USING btree (superseded_by) WHERE (superseded_by IS NOT NULL);


--
-- Name: idx_documents_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_documents_workspace ON public.documents USING btree (workspace_id) WHERE (workspace_id IS NOT NULL);


--
-- Name: idx_email_campaign_recipients_campaign; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_campaign_recipients_campaign ON public.email_campaign_recipients USING btree (campaign_id, status);


--
-- Name: idx_email_campaign_recipients_contact; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_campaign_recipients_contact ON public.email_campaign_recipients USING btree (contact_id);


--
-- Name: idx_email_campaign_recipients_conv; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_campaign_recipients_conv ON public.email_campaign_recipients USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_email_campaigns_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_campaigns_due ON public.email_campaigns USING btree (scheduled_for) WHERE (status = 'scheduled'::text);


--
-- Name: idx_email_campaigns_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_campaigns_event ON public.email_campaigns USING btree (event_id, created_at DESC);


--
-- Name: idx_email_lists_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_lists_event ON public.email_lists USING btree (event_id);


--
-- Name: idx_email_template_reviews_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_template_reviews_event ON public.email_template_reviews USING btree (event_id);


--
-- Name: idx_email_template_sends_template; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_template_sends_template ON public.email_template_sends USING btree (template_id, sent_at DESC);


--
-- Name: idx_email_templates_audience; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_templates_audience ON public.email_templates USING btree (audience_type, is_active) WHERE (audience_type IS NOT NULL);


--
-- Name: idx_email_templates_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_templates_category ON public.email_templates USING btree (category, name);


--
-- Name: idx_email_templates_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_templates_slug ON public.email_templates USING btree (slug);


--
-- Name: idx_event_access_assignments_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_access_assignments_event ON public.event_access_assignments USING btree (event_id);


--
-- Name: idx_event_access_assignments_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_access_assignments_expires_at ON public.event_access_assignments USING btree (expires_at) WHERE (expires_at IS NOT NULL);


--
-- Name: idx_event_access_assignments_global; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_event_access_assignments_global ON public.event_access_assignments USING btree (staff_id, role_id) WHERE (event_id IS NULL);


--
-- Name: idx_event_access_assignments_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_access_assignments_staff ON public.event_access_assignments USING btree (staff_id);


--
-- Name: idx_event_agenda_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_agenda_event_id ON public.event_agenda USING btree (event_id);


--
-- Name: idx_event_agenda_rooms_track; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_agenda_rooms_track ON public.event_agenda_rooms USING btree (track_id);


--
-- Name: idx_event_agenda_sessions_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_agenda_sessions_event_id ON public.event_agenda_sessions USING btree (event_id);


--
-- Name: idx_event_agenda_sessions_room; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_agenda_sessions_room ON public.event_agenda_sessions USING btree (room_id);


--
-- Name: idx_event_agenda_sessions_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_agenda_sessions_start ON public.event_agenda_sessions USING btree (event_id, start_timestamp);


--
-- Name: idx_event_agenda_sessions_track_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_agenda_sessions_track_id ON public.event_agenda_sessions USING btree (track_id);


--
-- Name: idx_event_agenda_track_konfhub_links_track_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_agenda_track_konfhub_links_track_id ON public.event_agenda_track_konfhub_links USING btree (track_id);


--
-- Name: idx_event_agenda_tracks_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_agenda_tracks_event_id ON public.event_agenda_tracks USING btree (event_id);


--
-- Name: idx_event_compiled_reference_latest; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_compiled_reference_latest ON public.event_compiled_reference USING btree (event_id, version DESC);


--
-- Name: idx_event_details_field_changes_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_details_field_changes_event ON public.event_details_field_changes USING btree (event_id, changed_at DESC);


--
-- Name: idx_event_form_schemas_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_form_schemas_event ON public.event_form_schemas USING btree (event_id, form_type);


--
-- Name: idx_event_hubspot_forms_hs_form_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_hubspot_forms_hs_form_id ON public.event_hubspot_forms USING btree (hubspot_form_id);


--
-- Name: idx_event_public_figure_changes_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_public_figure_changes_event ON public.event_public_figure_changes USING btree (event_id, changed_at DESC);


--
-- Name: idx_event_public_figure_reviews_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_public_figure_reviews_event ON public.event_public_figure_reviews USING btree (event_id);


--
-- Name: idx_event_public_figure_usages_figure; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_public_figure_usages_figure ON public.event_public_figure_usages USING btree (figure_id);


--
-- Name: idx_event_public_figures_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_public_figures_event ON public.event_public_figures USING btree (event_id, is_active);


--
-- Name: idx_event_public_figures_phase; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_public_figures_phase ON public.event_public_figures USING btree (event_id, phase, is_active);


--
-- Name: idx_event_sites_domain; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_sites_domain ON public.event_sites USING btree (registrable_domain);


--
-- Name: idx_event_speakers_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_speakers_event_id ON public.event_speakers USING btree (event_id);


--
-- Name: idx_event_sponsors_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_sponsors_event_id ON public.event_sponsors USING btree (event_id);


--
-- Name: idx_event_team_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_team_event_id ON public.event_team_members USING btree (event_id);


--
-- Name: idx_event_validation_rules_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_validation_rules_event ON public.event_validation_rules USING btree (event_id) WHERE is_active;


--
-- Name: idx_event_vips_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_event_vips_event ON public.event_vips USING btree (event_id, name);


--
-- Name: idx_events_umbrella_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_events_umbrella_id ON public.events USING btree (umbrella_id) WHERE (umbrella_id IS NOT NULL);


--
-- Name: idx_external_approval_cc_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_external_approval_cc_parent ON public.announcement_external_approval_cc USING btree (parent_approval_id);


--
-- Name: idx_feature_activity_feat; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feature_activity_feat ON public.feature_activity USING btree (feature, accessed_at DESC);


--
-- Name: idx_feature_activity_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feature_activity_staff ON public.feature_activity USING btree (staff_id, accessed_at DESC);


--
-- Name: idx_feature_activity_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_feature_activity_time ON public.feature_activity USING btree (accessed_at DESC);


--
-- Name: idx_figure_reviewers_review; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_figure_reviewers_review ON public.event_public_figure_reviewers USING btree (review_id);


--
-- Name: idx_figure_reviewers_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_figure_reviewers_staff ON public.event_public_figure_reviewers USING btree (staff_id) WHERE (staff_id IS NOT NULL);


--
-- Name: idx_form_submissions_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_form_submissions_event ON public.stakeholder_form_submissions USING btree (event_id, form_type, status);


--
-- Name: idx_github_pr_reviews_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_github_pr_reviews_status ON public.github_pr_reviews USING btree (status);


--
-- Name: idx_guest_invite_sends_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_guest_invite_sends_event ON public.guest_invite_sends USING btree (event_id, created_at DESC);


--
-- Name: idx_guest_invite_sends_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_guest_invite_sends_speaker ON public.guest_invite_sends USING btree (speaker_id, created_at DESC);


--
-- Name: idx_health_site_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_health_site_time ON public.site_health_checks USING btree (site_id, checked_at DESC);


--
-- Name: idx_kb_field_registry_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kb_field_registry_type ON public.kb_field_registry USING btree (processor_type);


--
-- Name: idx_kb_gap_sessions_doc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kb_gap_sessions_doc ON public.kb_gap_sessions USING btree (document_id);


--
-- Name: idx_kb_gap_sessions_resolved; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kb_gap_sessions_resolved ON public.kb_gap_sessions USING btree (resolved);


--
-- Name: idx_kb_intel_items_run_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kb_intel_items_run_id ON public.kb_intel_items USING btree (run_id);


--
-- Name: idx_kb_intel_items_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kb_intel_items_source ON public.kb_intel_items USING btree (source_id);


--
-- Name: idx_kb_intel_items_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kb_intel_items_status ON public.kb_intel_items USING btree (status);


--
-- Name: idx_kb_intel_runs_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kb_intel_runs_status ON public.kb_intel_runs USING btree (status);


--
-- Name: idx_kb_intel_sources_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_kb_intel_sources_active ON public.kb_intel_sources USING btree (is_active);


--
-- Name: idx_login_attempts_email_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_login_attempts_email_time ON public.login_attempts USING btree (email, attempted_at DESC);


--
-- Name: idx_login_attempts_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_login_attempts_staff ON public.login_attempts USING btree (staff_id, attempted_at DESC);


--
-- Name: idx_login_attempts_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_login_attempts_time ON public.login_attempts USING btree (attempted_at DESC);


--
-- Name: idx_market_intel_companies_domain; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_companies_domain ON public.market_intel_companies USING btree (official_domain);


--
-- Name: idx_market_intel_companies_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_companies_name ON public.market_intel_companies USING btree (canonical_name);


--
-- Name: idx_market_intel_companies_scan_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_companies_scan_id ON public.market_intel_companies USING btree (scan_id);


--
-- Name: idx_market_intel_companies_tier; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_companies_tier ON public.market_intel_companies USING btree (tier);


--
-- Name: idx_market_intel_companies_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_companies_type ON public.market_intel_companies USING btree (participant_type);


--
-- Name: idx_market_intel_jobs_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_jobs_event_id ON public.market_intel_jobs USING btree (event_id);


--
-- Name: idx_market_intel_jobs_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_jobs_status ON public.market_intel_jobs USING btree (status);


--
-- Name: idx_market_intel_scans_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_scans_event_id ON public.market_intel_scans USING btree (event_id);


--
-- Name: idx_market_intel_scans_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_scans_job_id ON public.market_intel_scans USING btree (job_id);


--
-- Name: idx_market_intel_scans_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_scans_status ON public.market_intel_scans USING btree (status);


--
-- Name: idx_market_intel_speakers_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_speakers_event_id ON public.market_intel_speakers USING btree (event_id);


--
-- Name: idx_market_intel_speakers_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_speakers_job_id ON public.market_intel_speakers USING btree (job_id);


--
-- Name: idx_market_intel_speakers_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_speakers_name ON public.market_intel_speakers USING btree (speaker_name);


--
-- Name: idx_market_intel_speakers_scan_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_market_intel_speakers_scan_id ON public.market_intel_speakers USING btree (scan_id);


--
-- Name: idx_media_interest_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_media_interest_event ON public.media_interest_requests USING btree (event_id, status);


--
-- Name: idx_media_interest_one_per_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_media_interest_one_per_speaker ON public.media_interest_requests USING btree (event_id, speaker_id);


--
-- Name: idx_memento_batches_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memento_batches_event ON public.memento_batches USING btree (event_id, shared_at DESC);


--
-- Name: idx_memento_dispatches_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memento_dispatches_batch ON public.memento_dispatches USING btree (batch_id, requested_at DESC);


--
-- Name: idx_memento_dispatches_one_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_memento_dispatches_one_active ON public.memento_dispatches USING btree (batch_id) WHERE (status = ANY (ARRAY['requested'::text, 'sent'::text, 'downloaded'::text, 'issue'::text]));


--
-- Name: idx_memento_dispatches_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memento_dispatches_vendor ON public.memento_dispatches USING btree (vendor_id, status);


--
-- Name: idx_memento_items_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_memento_items_speaker ON public.memento_batch_items USING btree (speaker_id);


--
-- Name: idx_messaging_doc_audit_doc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messaging_doc_audit_doc ON public.messaging_doc_audit USING btree (doc_id, created_at DESC);


--
-- Name: idx_messaging_doc_audit_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messaging_doc_audit_staff ON public.messaging_doc_audit USING btree (staff_id, created_at DESC);


--
-- Name: idx_messaging_doc_edits_doc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messaging_doc_edits_doc ON public.event_messaging_doc_edits USING btree (doc_id, applied_at);


--
-- Name: idx_messaging_docs_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messaging_docs_event ON public.event_messaging_docs USING btree (event_id, status);


--
-- Name: idx_messaging_docs_event_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_messaging_docs_event_role ON public.event_messaging_docs USING btree (event_id, role, status);


--
-- Name: idx_module_access_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_module_access_module ON public.module_access USING btree (module_key);


--
-- Name: idx_ops_access_audit_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_access_audit_event ON public.ops_access_audit USING btree (event_id, created_at DESC);


--
-- Name: idx_ops_access_audit_umbrella; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_access_audit_umbrella ON public.ops_access_audit USING btree (umbrella_id, created_at DESC);


--
-- Name: idx_ops_batch_items_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_batch_items_batch ON public.ops_license_batch_items USING btree (batch_id);


--
-- Name: idx_ops_doc_reminders_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_doc_reminders_speaker ON public.ops_document_reminders USING btree (speaker_id, sent_at DESC);


--
-- Name: idx_ops_event_vendors_umbrella; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_event_vendors_umbrella ON public.ops_event_vendors USING btree (umbrella_id);


--
-- Name: idx_ops_event_vendors_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_event_vendors_vendor ON public.ops_event_vendors USING btree (vendor_id);


--
-- Name: idx_ops_license_batches_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_license_batches_event ON public.ops_license_batches USING btree (event_id);


--
-- Name: idx_ops_license_batches_umbrella; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_license_batches_umbrella ON public.ops_license_batches USING btree (umbrella_id);


--
-- Name: idx_ops_license_batches_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_license_batches_vendor ON public.ops_license_batches USING btree (vendor_id);


--
-- Name: idx_ops_license_file_batches_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_license_file_batches_batch ON public.ops_license_file_batches USING btree (batch_id);


--
-- Name: idx_ops_license_files_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_license_files_event ON public.ops_license_files USING btree (event_id);


--
-- Name: idx_ops_license_files_umbrella; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_license_files_umbrella ON public.ops_license_files USING btree (umbrella_id);


--
-- Name: idx_ops_section_assign_event; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_ops_section_assign_event ON public.ops_section_assignments USING btree (event_id, section, staff_id) WHERE (event_id IS NOT NULL);


--
-- Name: idx_ops_section_assign_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_section_assign_staff ON public.ops_section_assignments USING btree (staff_id);


--
-- Name: idx_ops_section_assign_umbrella; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_ops_section_assign_umbrella ON public.ops_section_assignments USING btree (umbrella_id, section, staff_id) WHERE (umbrella_id IS NOT NULL);


--
-- Name: idx_ops_vendor_auth_events_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_vendor_auth_events_email ON public.ops_vendor_auth_events USING btree (email, created_at DESC);


--
-- Name: idx_ops_vendor_auth_events_ip; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_vendor_auth_events_ip ON public.ops_vendor_auth_events USING btree (ip, created_at DESC);


--
-- Name: idx_ops_vendor_contacts_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_vendor_contacts_vendor ON public.ops_vendor_contacts USING btree (vendor_id);


--
-- Name: idx_ops_vendor_otps_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_vendor_otps_user ON public.ops_vendor_otps USING btree (user_id, created_at DESC);


--
-- Name: idx_ops_vendor_sessions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_vendor_sessions_user ON public.ops_vendor_sessions USING btree (user_id);


--
-- Name: idx_ops_vendor_tokens_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_vendor_tokens_user ON public.ops_vendor_tokens USING btree (user_id);


--
-- Name: idx_ops_vendor_users_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ops_vendor_users_vendor ON public.ops_vendor_users USING btree (vendor_id);


--
-- Name: idx_pilot_checklist_assigned; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pilot_checklist_assigned ON public.pilot_checklist_items USING btree (assigned_to);


--
-- Name: idx_pilot_checklist_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pilot_checklist_project ON public.pilot_checklist_items USING btree (project_id);


--
-- Name: idx_pilot_members_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_pilot_members_staff ON public.pilot_project_members USING btree (staff_id);


--
-- Name: idx_platform_api_access_log_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_platform_api_access_log_token ON public.platform_api_access_log USING btree (token_id, requested_at DESC);


--
-- Name: idx_post_comments_post_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_post_comments_post_id ON public.content_post_comments USING btree (post_id);


--
-- Name: idx_press_release_versions_pr; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_press_release_versions_pr ON public.press_release_versions USING btree (press_release_id);


--
-- Name: idx_press_releases_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_press_releases_event ON public.press_releases USING btree (event_id);


--
-- Name: idx_raci_app_cp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raci_app_cp ON public.event_raci_approvals USING btree (checkpoint_id);


--
-- Name: idx_raci_cp_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raci_cp_event ON public.event_raci_checkpoints USING btree (event_id);


--
-- Name: idx_raci_cp_phase; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raci_cp_phase ON public.event_raci_checkpoints USING btree (event_id, phase);


--
-- Name: idx_raci_cp_track; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raci_cp_track ON public.event_raci_checkpoints USING btree (event_id, cycle_track);


--
-- Name: idx_raci_hist_cp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raci_hist_cp ON public.event_raci_history USING btree (checkpoint_id);


--
-- Name: idx_raci_ovr_cp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_raci_ovr_cp ON public.event_raci_overrides USING btree (checkpoint_id);


--
-- Name: idx_review_comments_review; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_review_comments_review ON public.review_comments USING btree (review_id, created_at);


--
-- Name: idx_sensitive_docs_active_expiry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensitive_docs_active_expiry ON public.speaker_sensitive_documents USING btree (retention_expires_at) WHERE (deleted_at IS NULL);


--
-- Name: idx_sensitive_docs_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensitive_docs_event ON public.speaker_sensitive_documents USING btree (event_id);


--
-- Name: idx_sensitive_docs_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sensitive_docs_speaker ON public.speaker_sensitive_documents USING btree (speaker_id);


--
-- Name: idx_session_lower_thirds_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_session_lower_thirds_event ON public.session_lower_thirds USING btree (event_id);


--
-- Name: idx_session_lower_thirds_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_session_lower_thirds_session ON public.session_lower_thirds USING btree (agenda_session_id);


--
-- Name: idx_session_thumbnail_changes_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_session_thumbnail_changes_event ON public.session_thumbnail_changes USING btree (event_id, changed_at DESC);


--
-- Name: idx_session_thumbnails_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_session_thumbnails_event ON public.session_thumbnails USING btree (event_id);


--
-- Name: idx_session_videos_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_session_videos_event ON public.session_videos USING btree (event_id, created_at DESC);


--
-- Name: idx_short_jobs_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_short_jobs_status ON public.short_jobs USING btree (status, created_at);


--
-- Name: idx_short_publications_open; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_short_publications_open ON public.short_publications USING btree (status) WHERE (status = ANY (ARRAY['preparing'::text, 'queued'::text, 'scheduled'::text]));


--
-- Name: idx_short_publications_short; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_short_publications_short ON public.short_publications USING btree (short_id, created_at);


--
-- Name: idx_short_recipients_round; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_short_recipients_round ON public.short_approval_recipients USING btree (round_id);


--
-- Name: idx_shorts_video; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_shorts_video ON public.session_video_shorts USING btree (session_video_id, rank);


--
-- Name: idx_social_accounts_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_social_accounts_event_id ON public.connected_social_accounts USING btree (event_id);


--
-- Name: idx_speaker_additional_contacts_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_additional_contacts_speaker ON public.speaker_additional_contacts USING btree (speaker_id);


--
-- Name: idx_speaker_comm_requests_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_comm_requests_speaker ON public.speaker_communication_requests USING btree (speaker_id, requested_at DESC);


--
-- Name: idx_speaker_comm_requests_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_comm_requests_token ON public.speaker_communication_requests USING btree (token);


--
-- Name: idx_speaker_email_batches_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_email_batches_event ON public.speaker_email_batches USING btree (event_id, created_at DESC);


--
-- Name: idx_speaker_email_drafts_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_email_drafts_owner ON public.speaker_email_drafts USING btree (event_id, owner, updated_at DESC);


--
-- Name: idx_speaker_email_sends_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_email_sends_batch ON public.speaker_email_sends USING btree (batch_id);


--
-- Name: idx_speaker_email_sends_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_email_sends_event ON public.speaker_email_sends USING btree (event_id, created_at DESC);


--
-- Name: idx_speaker_email_sends_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_email_sends_speaker ON public.speaker_email_sends USING btree (speaker_id, created_at DESC);


--
-- Name: idx_speaker_lifecycle_changes_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_lifecycle_changes_event ON public.speaker_lifecycle_changes USING btree (event_id, changed_at);


--
-- Name: idx_speaker_lifecycle_changes_speaker; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_lifecycle_changes_speaker ON public.speaker_lifecycle_changes USING btree (speaker_id, changed_at);


--
-- Name: idx_speaker_travel_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_travel_event ON public.speaker_travel USING btree (event_id);


--
-- Name: idx_speaker_travel_log_travel; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speaker_travel_log_travel ON public.speaker_travel_log USING btree (travel_id);


--
-- Name: idx_speakers_announcement_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_speakers_announcement_status ON public.event_speakers USING btree (event_id, announcement_status);


--
-- Name: idx_sponsors_announcement_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sponsors_announcement_status ON public.event_sponsors USING btree (event_id, announcement_status, partner_type);


--
-- Name: idx_staff_members_access_roles; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_members_access_roles ON public.staff_members USING gin (access_roles);


--
-- Name: idx_staff_members_account_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_members_account_type ON public.staff_members USING btree (account_type);


--
-- Name: idx_stakeholder_form_submissions_hs_dedupe; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stakeholder_form_submissions_hs_dedupe ON public.stakeholder_form_submissions USING btree (hubspot_submission_key, submitted_at);


--
-- Name: idx_stakeholder_invites_event_form; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stakeholder_invites_event_form ON public.stakeholder_invites USING btree (event_id, form_type, status);


--
-- Name: idx_stakeholder_invites_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_stakeholder_invites_token ON public.stakeholder_invites USING btree (invite_token);


--
-- Name: idx_tm_one_active_timer_per_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_tm_one_active_timer_per_staff ON public.task_manager_time_logs USING btree (staff_id) WHERE (end_time IS NULL);


--
-- Name: idx_tm_tasks_archived; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tm_tasks_archived ON public.task_manager_tasks USING btree (archived_at);


--
-- Name: idx_tm_tasks_assigned_to; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tm_tasks_assigned_to ON public.task_manager_tasks USING btree (assigned_to);


--
-- Name: idx_tm_tasks_assigned_to_changed_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tm_tasks_assigned_to_changed_at ON public.task_manager_tasks USING btree (assigned_to, assigned_to_changed_at);


--
-- Name: idx_tm_tasks_event; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tm_tasks_event ON public.task_manager_tasks USING btree (event_id);


--
-- Name: idx_tm_tasks_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tm_tasks_status ON public.task_manager_tasks USING btree (status);


--
-- Name: idx_tm_time_logs_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tm_time_logs_task ON public.task_manager_time_logs USING btree (task_id);


--
-- Name: idx_umbrella_access_staff; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_umbrella_access_staff ON public.umbrella_access_assignments USING btree (staff_id);


--
-- Name: idx_umbrella_access_umbrella; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_umbrella_access_umbrella ON public.umbrella_access_assignments USING btree (umbrella_id);


--
-- Name: idx_validation_rule_changes_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_validation_rule_changes_owner ON public.validation_rule_changes USING btree (owner, changed_at DESC);


--
-- Name: idx_validation_rule_changes_rule; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_validation_rule_changes_rule ON public.validation_rule_changes USING btree (rule_id);


--
-- Name: idx_validation_rules_suggested; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_validation_rules_suggested ON public.event_validation_rules USING btree (event_id) WHERE (review_status = 'suggested'::text);


--
-- Name: idx_vendor_contacts_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_vendor_contacts_vendor ON public.vendor_contacts USING btree (vendor_staff_id);


--
-- Name: idx_video_jobs_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_jobs_queue ON public.video_jobs USING btree (status, created_at) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));


--
-- Name: idx_video_jobs_video; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_video_jobs_video ON public.video_jobs USING btree (session_video_id, created_at DESC);


--
-- Name: intelligence_reports_generated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX intelligence_reports_generated_at_idx ON public.intelligence_reports USING btree (generated_at DESC);


--
-- Name: interview_app_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX interview_app_idx ON public.interview_rounds USING btree (application_id);


--
-- Name: interview_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX interview_date_idx ON public.interview_rounds USING btree (scheduled_at);


--
-- Name: job_req_dept_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_req_dept_idx ON public.job_requisitions USING btree (department);


--
-- Name: job_req_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX job_req_status_idx ON public.job_requisitions USING btree (status);


--
-- Name: leave_balances_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_balances_staff_idx ON public.staff_leave_balances USING btree (staff_id, year);


--
-- Name: leave_requests_dates_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_requests_dates_idx ON public.staff_leave_requests USING btree (start_date, end_date);


--
-- Name: leave_requests_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_requests_staff_idx ON public.staff_leave_requests USING btree (staff_id);


--
-- Name: leave_requests_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_requests_status_idx ON public.staff_leave_requests USING btree (status);


--
-- Name: login_attempts_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_attempts_email_idx ON public.login_attempts USING btree (email);


--
-- Name: onboarding_template_tasks_tmpl_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX onboarding_template_tasks_tmpl_idx ON public.onboarding_template_tasks USING btree (template_id);


--
-- Name: overhead_alloc_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX overhead_alloc_event_idx ON public.overhead_event_allocations USING btree (event_id);


--
-- Name: overhead_config_comp_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX overhead_config_comp_idx ON public.overhead_config USING btree (component);


--
-- Name: overhead_config_month_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX overhead_config_month_idx ON public.overhead_config USING btree (period_month);


--
-- Name: perf_reviews_period_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX perf_reviews_period_idx ON public.performance_reviews USING btree (review_period);


--
-- Name: perf_reviews_reviewer_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX perf_reviews_reviewer_idx ON public.performance_reviews USING btree (reviewer_id);


--
-- Name: perf_reviews_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX perf_reviews_staff_idx ON public.performance_reviews USING btree (staff_id);


--
-- Name: platform_reviews_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX platform_reviews_created_idx ON public.platform_reviews USING btree (created_at DESC);


--
-- Name: platform_reviews_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX platform_reviews_status_idx ON public.platform_reviews USING btree (status);


--
-- Name: platform_reviews_tool_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX platform_reviews_tool_idx ON public.platform_reviews USING btree (tool);


--
-- Name: sd_audit_company_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_audit_company_idx ON public.sd_enrichment_audit USING btree (company_id, created_at DESC);


--
-- Name: sd_audit_contact_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_audit_contact_idx ON public.sd_enrichment_audit USING btree (contact_id, created_at DESC);


--
-- Name: sd_audit_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_audit_created_idx ON public.sd_enrichment_audit USING btree (created_at DESC);


--
-- Name: sd_audit_tool_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_audit_tool_idx ON public.sd_enrichment_audit USING btree (source_tool, created_at DESC);


--
-- Name: sd_company_domain_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sd_company_domain_idx ON public.sd_company_records USING btree (domain) WHERE (domain IS NOT NULL);


--
-- Name: sd_company_name_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_company_name_idx ON public.sd_company_records USING btree (lower(name));


--
-- Name: sd_company_pv_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_company_pv_gin ON public.sd_company_records USING gin (property_values);


--
-- Name: sd_company_updated_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_company_updated_idx ON public.sd_company_records USING btree (updated_at DESC);


--
-- Name: sd_contact_company_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_contact_company_idx ON public.sd_contact_records USING btree (company_record_id);


--
-- Name: sd_contact_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_contact_created_idx ON public.sd_contact_records USING btree (created_at DESC);


--
-- Name: sd_contact_enriched_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_contact_enriched_idx ON public.sd_contact_records USING btree (last_enriched_at DESC);


--
-- Name: sd_contact_linkedin_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sd_contact_linkedin_idx ON public.sd_contact_records USING btree (linkedin_url) WHERE (linkedin_url IS NOT NULL);


--
-- Name: sd_contact_pv_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_contact_pv_gin ON public.sd_contact_records USING gin (property_values);


--
-- Name: sd_contact_updated_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_contact_updated_idx ON public.sd_contact_records USING btree (updated_at DESC);


--
-- Name: sd_extraction_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_extraction_status_idx ON public.sd_extractions USING btree (status);


--
-- Name: sd_extraction_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_extraction_type_idx ON public.sd_extractions USING btree (source_type, created_at DESC);


--
-- Name: sd_extraction_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_extraction_user_idx ON public.sd_extractions USING btree (user_id, created_at DESC);


--
-- Name: sd_icp_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_icp_status_idx ON public.sd_icp_searches USING btree (status);


--
-- Name: sd_icp_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_icp_user_idx ON public.sd_icp_searches USING btree (user_id, created_at DESC);


--
-- Name: sd_pipeline_assigned_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_pipeline_assigned_idx ON public.sd_contact_pipeline USING btree (assigned_to);


--
-- Name: sd_pipeline_contact_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sd_pipeline_contact_event_idx ON public.sd_contact_pipeline USING btree (contact_id, event_id) WHERE (event_id IS NOT NULL);


--
-- Name: sd_pipeline_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_pipeline_event_idx ON public.sd_contact_pipeline USING btree (event_id);


--
-- Name: sd_pipeline_stage_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_pipeline_stage_idx ON public.sd_contact_pipeline USING btree (stage);


--
-- Name: sd_scores_contact_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_scores_contact_idx ON public.sd_contact_scores USING btree (contact_id);


--
-- Name: sd_scores_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_scores_event_idx ON public.sd_contact_scores USING btree (event_id);


--
-- Name: sd_usage_user_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sd_usage_user_date_idx ON public.sd_lookup_usage USING btree (user_id, lookup_date);


--
-- Name: session_video_approval_recipients_round_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX session_video_approval_recipients_round_idx ON public.session_video_approval_recipients USING btree (round_id);


--
-- Name: session_video_approval_rounds_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX session_video_approval_rounds_one_pending ON public.session_video_approval_rounds USING btree (session_video_id, layer) WHERE (status = 'pending'::text);


--
-- Name: session_video_approval_rounds_video_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX session_video_approval_rounds_video_idx ON public.session_video_approval_rounds USING btree (session_video_id, layer, sent_at DESC);


--
-- Name: session_video_session_playlist_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX session_video_session_playlist_event_idx ON public.session_video_session_playlist USING btree (event_id);


--
-- Name: session_video_youtube_links_video; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX session_video_youtube_links_video ON public.session_video_youtube_links USING btree (event_id, youtube_video_id);


--
-- Name: session_videos_final_share_token_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX session_videos_final_share_token_idx ON public.session_videos USING btree (final_share_token) WHERE (final_share_token IS NOT NULL);


--
-- Name: session_videos_preview_share_token_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX session_videos_preview_share_token_idx ON public.session_videos USING btree (preview_share_token) WHERE (preview_share_token IS NOT NULL);


--
-- Name: speaker_konfhub_registration_jobs_speaker_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX speaker_konfhub_registration_jobs_speaker_id_idx ON public.speaker_konfhub_registration_jobs USING btree (speaker_id);


--
-- Name: speaker_photo_clean_jobs_speaker_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX speaker_photo_clean_jobs_speaker_id_idx ON public.speaker_photo_clean_jobs USING btree (speaker_id);


--
-- Name: speaker_proposal_batches_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX speaker_proposal_batches_event_idx ON public.speaker_proposal_batches USING btree (event_id, created_at DESC);


--
-- Name: speaker_proposal_candidates_batch_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX speaker_proposal_candidates_batch_idx ON public.speaker_proposal_candidates USING btree (batch_id, "position");


--
-- Name: speaker_proposal_comments_candidate_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX speaker_proposal_comments_candidate_idx ON public.speaker_proposal_comments USING btree (candidate_id, created_at);


--
-- Name: speaker_proposal_reviewers_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX speaker_proposal_reviewers_email_idx ON public.speaker_proposal_reviewers USING btree (batch_id, lower(email));


--
-- Name: speaker_proposal_tracks_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX speaker_proposal_tracks_event_idx ON public.speaker_proposal_tracks USING btree (event_id, "position");


--
-- Name: staff_assets_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_assets_staff_idx ON public.staff_assets USING btree (staff_id);


--
-- Name: staff_assets_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_assets_type_idx ON public.staff_assets USING btree (asset_type);


--
-- Name: staff_attendance_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_attendance_date_idx ON public.staff_attendance USING btree (date);


--
-- Name: staff_attendance_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_attendance_staff_idx ON public.staff_attendance USING btree (staff_id);


--
-- Name: staff_attendance_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_attendance_status_idx ON public.staff_attendance USING btree (status, date);


--
-- Name: staff_contracts_end_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_contracts_end_idx ON public.staff_contracts USING btree (contract_end_date) WHERE (contract_end_date IS NOT NULL);


--
-- Name: staff_contracts_prob_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_contracts_prob_idx ON public.staff_contracts USING btree (probation_end) WHERE (probation_end IS NOT NULL);


--
-- Name: staff_contracts_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_contracts_staff_idx ON public.staff_contracts USING btree (staff_id);


--
-- Name: staff_contracts_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_contracts_status_idx ON public.staff_contracts USING btree (employment_status);


--
-- Name: staff_hr_docs_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_hr_docs_expiry_idx ON public.staff_hr_documents USING btree (expiry_date) WHERE (expiry_date IS NOT NULL);


--
-- Name: staff_hr_docs_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_hr_docs_staff_idx ON public.staff_hr_documents USING btree (staff_id);


--
-- Name: staff_hr_docs_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_hr_docs_type_idx ON public.staff_hr_documents USING btree (doc_type);


--
-- Name: staff_leave_balances_hrms_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_leave_balances_hrms_idx ON public.staff_leave_balances USING btree (hrms_balance_id);


--
-- Name: staff_members_company_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_members_company_idx ON public.staff_members USING btree (company);


--
-- Name: staff_members_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_members_email_idx ON public.staff_members USING btree (email);


--
-- Name: staff_members_employee_code_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_members_employee_code_idx ON public.staff_members USING btree (employee_code);


--
-- Name: staff_members_job_level_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_members_job_level_idx ON public.staff_members USING btree (job_level);


--
-- Name: staff_members_manager_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_members_manager_idx ON public.staff_members USING btree (manager_id);


--
-- Name: staff_members_office_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_members_office_idx ON public.staff_members USING btree (office_id);


--
-- Name: staff_offboarding_tasks_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_offboarding_tasks_idx ON public.staff_offboarding_tasks USING btree (offboarding_id);


--
-- Name: staff_onboarding_tasks_ob_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_onboarding_tasks_ob_idx ON public.staff_onboarding_tasks USING btree (onboarding_id);


--
-- Name: staff_onboarding_tasks_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_onboarding_tasks_status ON public.staff_onboarding_tasks USING btree (status);


--
-- Name: staff_timesheets_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_timesheets_date_idx ON public.staff_timesheets USING btree (date);


--
-- Name: staff_timesheets_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_timesheets_event_idx ON public.staff_timesheets USING btree (event_id);


--
-- Name: staff_timesheets_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX staff_timesheets_staff_idx ON public.staff_timesheets USING btree (staff_id);


--
-- Name: training_certs_expiry_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX training_certs_expiry_idx ON public.training_certificates USING btree (expires_at) WHERE (expires_at IS NOT NULL);


--
-- Name: training_certs_staff_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX training_certs_staff_idx ON public.training_certificates USING btree (staff_id);


--
-- Name: uniq_access_requests_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_access_requests_pending ON public.access_requests USING btree (staff_id, tool_key) WHERE (status = 'pending'::text);


--
-- Name: uq_email_templates_event_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_email_templates_event_kind ON public.email_templates USING btree (event_id, kind) WHERE (event_id IS NOT NULL);


--
-- Name: uq_event_agenda_sessions_konfhub; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_event_agenda_sessions_konfhub ON public.event_agenda_sessions USING btree (event_id, konfhub_session_id) WHERE (konfhub_session_id IS NOT NULL);


--
-- Name: uq_event_public_figures_label; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_event_public_figures_label ON public.event_public_figures USING btree (event_id, phase, COALESCE(group_label, ''::text), lower(label)) WHERE is_active;


--
-- Name: uq_event_speakers_guest_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_event_speakers_guest_code ON public.event_speakers USING btree (event_id, guest_invite_code) WHERE (guest_invite_code IS NOT NULL);


--
-- Name: uq_figure_approvers_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_figure_approvers_email ON public.event_public_figure_approvers USING btree (event_id, lower(email));


--
-- Name: uq_figure_decisions_reviewer; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_figure_decisions_reviewer ON public.event_public_figure_decisions USING btree (review_id, figure_id, reviewer_id);


--
-- Name: uq_ops_batch_items_speaker_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_ops_batch_items_speaker_active ON public.ops_license_batch_items USING btree (speaker_id) WHERE active;


--
-- Name: uq_ops_vendor_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_ops_vendor_users_email ON public.ops_vendor_users USING btree (lower(email));


--
-- Name: uq_ops_vendors_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_ops_vendors_name ON public.ops_vendors USING btree (lower(name));


--
-- Name: uq_short_jobs_one_queued; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_short_jobs_one_queued ON public.short_jobs USING btree (short_id, kind, COALESCE(format, ''::text)) WHERE (status = 'queued'::text);


--
-- Name: uq_short_rounds_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_short_rounds_one_pending ON public.short_approval_rounds USING btree (session_video_id, layer) WHERE (status = 'pending'::text);


--
-- Name: uq_video_jobs_one_queued; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_video_jobs_one_queued ON public.video_jobs USING btree (session_video_id, kind) WHERE (status = 'queued'::text);


--
-- Name: vendor_payments_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vendor_payments_due_idx ON public.vendor_payments USING btree (due_date);


--
-- Name: vendor_payments_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vendor_payments_event_idx ON public.vendor_payments USING btree (event_id);


--
-- Name: vendor_payments_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX vendor_payments_status_idx ON public.vendor_payments USING btree (status);


--
-- Name: website_admin_audit_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX website_admin_audit_event_idx ON public.website_admin_audit USING btree (event_id, created_at DESC);


--
-- Name: website_versions_lookup_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX website_versions_lookup_idx ON public.website_versions USING btree (event_id, kind, created_at DESC);


--
-- Name: weekly_leaderboard_snapshots_staff_week_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX weekly_leaderboard_snapshots_staff_week_idx ON public.weekly_leaderboard_snapshots USING btree (staff_id, week_start DESC);


--
-- Name: weekly_leaderboard_snapshots_week_rank_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX weekly_leaderboard_snapshots_week_rank_idx ON public.weekly_leaderboard_snapshots USING btree (week_start, rank);


--
-- Name: weekly_snapshots_event_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX weekly_snapshots_event_idx ON public.commercial_weekly_snapshots USING btree (event_id);


--
-- Name: weekly_snapshots_week_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX weekly_snapshots_week_idx ON public.commercial_weekly_snapshots USING btree (week_start);


--
-- Name: company_figures company_figures_after_update_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER company_figures_after_update_trg AFTER UPDATE ON public.company_figures FOR EACH ROW EXECUTE FUNCTION public.company_figures_after_update();


--
-- Name: fp_approval_rules fp_approval_rules_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_approval_rules_no_delete BEFORE DELETE ON public.fp_approval_rules FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_approval_steps fp_approval_steps_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_approval_steps_no_delete BEFORE DELETE ON public.fp_approval_steps FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_approval_steps fp_approval_steps_no_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_approval_steps_no_update BEFORE UPDATE ON public.fp_approval_steps FOR EACH ROW EXECUTE FUNCTION public.fp_block_update();


--
-- Name: fp_audit_log fp_audit_log_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_audit_log_no_delete BEFORE DELETE ON public.fp_audit_log FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_audit_log fp_audit_log_no_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_audit_log_no_update BEFORE UPDATE ON public.fp_audit_log FOR EACH ROW EXECUTE FUNCTION public.fp_block_update();


--
-- Name: fp_comments fp_comments_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_comments_no_delete BEFORE DELETE ON public.fp_comments FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_commitments fp_commitments_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_commitments_no_delete BEFORE DELETE ON public.fp_commitments FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_documents fp_documents_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_documents_no_delete BEFORE DELETE ON public.fp_documents FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_documents fp_documents_void_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_documents_void_only BEFORE UPDATE ON public.fp_documents FOR EACH ROW EXECUTE FUNCTION public.fp_documents_void_only();


--
-- Name: fp_email_log fp_email_log_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_email_log_no_delete BEFORE DELETE ON public.fp_email_log FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_exchange_rates fp_exchange_rates_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_exchange_rates_no_delete BEFORE DELETE ON public.fp_exchange_rates FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_expense_groups fp_expense_groups_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_expense_groups_no_delete BEFORE DELETE ON public.fp_expense_groups FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_expense_types fp_expense_types_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_expense_types_no_delete BEFORE DELETE ON public.fp_expense_types FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_offices fp_offices_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_offices_no_delete BEFORE DELETE ON public.fp_offices FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_payment_runs fp_payment_runs_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_payment_runs_no_delete BEFORE DELETE ON public.fp_payment_runs FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_payments fp_payments_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_payments_no_delete BEFORE DELETE ON public.fp_payments FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_payments fp_payments_no_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_payments_no_update BEFORE UPDATE ON public.fp_payments FOR EACH ROW EXECUTE FUNCTION public.fp_block_update();


--
-- Name: fp_requests fp_requests_lock; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_requests_lock BEFORE UPDATE ON public.fp_requests FOR EACH ROW EXECUTE FUNCTION public.fp_requests_lock_guard();


--
-- Name: fp_requests fp_requests_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_requests_no_delete BEFORE DELETE ON public.fp_requests FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_role_assignments fp_role_assignments_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_role_assignments_no_delete BEFORE DELETE ON public.fp_role_assignments FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_run_items fp_run_items_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_run_items_no_delete BEFORE DELETE ON public.fp_run_items FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: fp_subscriptions fp_subscriptions_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER fp_subscriptions_no_delete BEFORE DELETE ON public.fp_subscriptions FOR EACH ROW EXECUTE FUNCTION public.fp_block_delete();


--
-- Name: platform_reviews platform_reviews_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_reviews_updated_at BEFORE UPDATE ON public.platform_reviews FOR EACH ROW EXECUTE FUNCTION public.update_platform_reviews_updated_at();


--
-- Name: event_websites trg_event_website_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_event_website_updated_at BEFORE UPDATE ON public.event_websites FOR EACH ROW EXECUTE FUNCTION public.update_event_website_updated_at();


--
-- Name: task_manager_tasks trg_task_manager_assigned_to_changed_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_task_manager_assigned_to_changed_at BEFORE INSERT OR UPDATE ON public.task_manager_tasks FOR EACH ROW EXECUTE FUNCTION public.task_manager_set_assigned_to_changed_at();


--
-- Name: access_requests access_requests_handled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES public.staff_members(id);


--
-- Name: access_requests access_requests_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: access_role_permissions access_role_permissions_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_role_permissions
    ADD CONSTRAINT access_role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.access_roles_catalog(id) ON DELETE CASCADE;


--
-- Name: access_roles_catalog access_roles_catalog_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_roles_catalog
    ADD CONSTRAINT access_roles_catalog_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: access_roles_catalog access_roles_catalog_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.access_roles_catalog
    ADD CONSTRAINT access_roles_catalog_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: active_drafts active_drafts_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.active_drafts
    ADD CONSTRAINT active_drafts_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: active_drafts active_drafts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.active_drafts
    ADD CONSTRAINT active_drafts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: active_sessions active_sessions_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.active_sessions
    ADD CONSTRAINT active_sessions_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: alert_recipients alert_recipients_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_recipients
    ADD CONSTRAINT alert_recipients_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: announcement_approvals announcement_approvals_announcement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_approvals
    ADD CONSTRAINT announcement_approvals_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES public.stakeholder_announcements(id) ON DELETE CASCADE;


--
-- Name: announcement_approvals announcement_approvals_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_approvals
    ADD CONSTRAINT announcement_approvals_approver_id_fkey FOREIGN KEY (approver_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: announcement_client_approval_cc announcement_client_approval_cc_parent_approval_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_client_approval_cc
    ADD CONSTRAINT announcement_client_approval_cc_parent_approval_id_fkey FOREIGN KEY (parent_approval_id) REFERENCES public.announcement_approvals(id) ON DELETE CASCADE;


--
-- Name: announcement_external_approval_cc announcement_external_approval_cc_parent_approval_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.announcement_external_approval_cc
    ADD CONSTRAINT announcement_external_approval_cc_parent_approval_id_fkey FOREIGN KEY (parent_approval_id) REFERENCES public.announcement_approvals(id) ON DELETE CASCADE;


--
-- Name: badge_approval_contacts badge_approval_contacts_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_contacts
    ADD CONSTRAINT badge_approval_contacts_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: badge_approval_contacts badge_approval_contacts_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_contacts
    ADD CONSTRAINT badge_approval_contacts_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: badge_approval_decisions badge_approval_decisions_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_decisions
    ADD CONSTRAINT badge_approval_decisions_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.badge_batch_items(id) ON DELETE CASCADE;


--
-- Name: badge_approval_decisions badge_approval_decisions_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_decisions
    ADD CONSTRAINT badge_approval_decisions_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.badge_approval_recipients(id) ON DELETE CASCADE;


--
-- Name: badge_approval_decisions badge_approval_decisions_round_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_decisions
    ADD CONSTRAINT badge_approval_decisions_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.badge_approval_rounds(id) ON DELETE CASCADE;


--
-- Name: badge_approval_recipients badge_approval_recipients_round_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_recipients
    ADD CONSTRAINT badge_approval_recipients_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.badge_approval_rounds(id) ON DELETE CASCADE;


--
-- Name: badge_approval_rounds badge_approval_rounds_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_rounds
    ADD CONSTRAINT badge_approval_rounds_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.badge_batches(id) ON DELETE CASCADE;


--
-- Name: badge_approval_rounds badge_approval_rounds_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_approval_rounds
    ADD CONSTRAINT badge_approval_rounds_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: badge_batch_items badge_batch_items_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batch_items
    ADD CONSTRAINT badge_batch_items_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.badge_batches(id) ON DELETE CASCADE;


--
-- Name: badge_batch_items badge_batch_items_moved_to_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batch_items
    ADD CONSTRAINT badge_batch_items_moved_to_batch_id_fkey FOREIGN KEY (moved_to_batch_id) REFERENCES public.badge_batches(id) ON DELETE SET NULL;


--
-- Name: badge_batch_items badge_batch_items_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batch_items
    ADD CONSTRAINT badge_batch_items_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE SET NULL;


--
-- Name: badge_batch_items badge_batch_items_vip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batch_items
    ADD CONSTRAINT badge_batch_items_vip_id_fkey FOREIGN KEY (vip_id) REFERENCES public.event_vips(id) ON DELETE SET NULL;


--
-- Name: badge_batches badge_batches_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batches
    ADD CONSTRAINT badge_batches_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: badge_batches badge_batches_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batches
    ADD CONSTRAINT badge_batches_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: badge_batches badge_batches_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_batches
    ADD CONSTRAINT badge_batches_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: badge_jobs badge_jobs_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_jobs
    ADD CONSTRAINT badge_jobs_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.badge_batches(id) ON DELETE CASCADE;


--
-- Name: badge_jobs badge_jobs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_jobs
    ADD CONSTRAINT badge_jobs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: badge_print_dispatches badge_print_dispatches_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_print_dispatches
    ADD CONSTRAINT badge_print_dispatches_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.badge_batches(id) ON DELETE CASCADE;


--
-- Name: badge_print_dispatches badge_print_dispatches_printed_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_print_dispatches
    ADD CONSTRAINT badge_print_dispatches_printed_confirmed_by_fkey FOREIGN KEY (printed_confirmed_by) REFERENCES public.ops_vendor_users(id) ON DELETE SET NULL;


--
-- Name: badge_print_dispatches badge_print_dispatches_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_print_dispatches
    ADD CONSTRAINT badge_print_dispatches_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: badge_print_dispatches badge_print_dispatches_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_print_dispatches
    ADD CONSTRAINT badge_print_dispatches_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: badge_print_dispatches badge_print_dispatches_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_print_dispatches
    ADD CONSTRAINT badge_print_dispatches_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: badge_print_dispatches badge_print_dispatches_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.badge_print_dispatches
    ADD CONSTRAINT badge_print_dispatches_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id) ON DELETE SET NULL;


--
-- Name: bd_workspace_members bd_workspace_members_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bd_workspace_members
    ADD CONSTRAINT bd_workspace_members_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: bd_workspace_members bd_workspace_members_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bd_workspace_members
    ADD CONSTRAINT bd_workspace_members_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.bd_workspaces(id) ON DELETE CASCADE;


--
-- Name: bd_workspaces bd_workspaces_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bd_workspaces
    ADD CONSTRAINT bd_workspaces_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: bespoke_projects bespoke_projects_commercial_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_projects
    ADD CONSTRAINT bespoke_projects_commercial_lead_id_fkey FOREIGN KEY (commercial_lead_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: bespoke_projects bespoke_projects_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_projects
    ADD CONSTRAINT bespoke_projects_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: bespoke_projects bespoke_projects_delegate_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_projects
    ADD CONSTRAINT bespoke_projects_delegate_lead_id_fkey FOREIGN KEY (delegate_lead_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: bespoke_projects bespoke_projects_design_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_projects
    ADD CONSTRAINT bespoke_projects_design_lead_id_fkey FOREIGN KEY (design_lead_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: bespoke_projects bespoke_projects_marketing_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_projects
    ADD CONSTRAINT bespoke_projects_marketing_lead_id_fkey FOREIGN KEY (marketing_lead_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: bespoke_projects bespoke_projects_operations_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_projects
    ADD CONSTRAINT bespoke_projects_operations_lead_id_fkey FOREIGN KEY (operations_lead_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: bespoke_projects bespoke_projects_production_advisor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.bespoke_projects
    ADD CONSTRAINT bespoke_projects_production_advisor_id_fkey FOREIGN KEY (production_advisor_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: build_request_files build_request_files_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_request_files
    ADD CONSTRAINT build_request_files_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.build_requests(id) ON DELETE CASCADE;


--
-- Name: build_request_replies build_request_replies_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_request_replies
    ADD CONSTRAINT build_request_replies_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.build_requests(id) ON DELETE CASCADE;


--
-- Name: build_requests build_requests_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_requests
    ADD CONSTRAINT build_requests_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.pilot_projects(id) ON DELETE CASCADE;


--
-- Name: candidate_applications candidate_applications_candidate_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_applications
    ADD CONSTRAINT candidate_applications_candidate_id_fkey FOREIGN KEY (candidate_id) REFERENCES public.candidates(id) ON DELETE CASCADE;


--
-- Name: candidate_applications candidate_applications_requisition_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_applications
    ADD CONSTRAINT candidate_applications_requisition_id_fkey FOREIGN KEY (requisition_id) REFERENCES public.job_requisitions(id) ON DELETE CASCADE;


--
-- Name: candidate_emails candidate_emails_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_emails
    ADD CONSTRAINT candidate_emails_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.candidate_applications(id) ON DELETE CASCADE;


--
-- Name: candidate_emails candidate_emails_sent_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_emails
    ADD CONSTRAINT candidate_emails_sent_by_id_fkey FOREIGN KEY (sent_by_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: candidates candidates_referred_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidates
    ADD CONSTRAINT candidates_referred_by_id_fkey FOREIGN KEY (referred_by_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: commercial_adjusted commercial_adjusted_adjusted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_adjusted
    ADD CONSTRAINT commercial_adjusted_adjusted_by_fkey FOREIGN KEY (adjusted_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: commercial_adjusted commercial_adjusted_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_adjusted
    ADD CONSTRAINT commercial_adjusted_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: commercial_approvals commercial_approvals_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_approvals
    ADD CONSTRAINT commercial_approvals_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: commercial_approvals commercial_approvals_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_approvals
    ADD CONSTRAINT commercial_approvals_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: commercial_approvals commercial_approvals_step_1_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_approvals
    ADD CONSTRAINT commercial_approvals_step_1_approver_id_fkey FOREIGN KEY (step_1_approver_id) REFERENCES public.staff_members(id);


--
-- Name: commercial_approvals commercial_approvals_step_2_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_approvals
    ADD CONSTRAINT commercial_approvals_step_2_approver_id_fkey FOREIGN KEY (step_2_approver_id) REFERENCES public.staff_members(id);


--
-- Name: commercial_approvals commercial_approvals_step_3_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_approvals
    ADD CONSTRAINT commercial_approvals_step_3_approver_id_fkey FOREIGN KEY (step_3_approver_id) REFERENCES public.staff_members(id);


--
-- Name: commercial_approvals commercial_approvals_step_4_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_approvals
    ADD CONSTRAINT commercial_approvals_step_4_approver_id_fkey FOREIGN KEY (step_4_approver_id) REFERENCES public.staff_members(id);


--
-- Name: commercial_inventory commercial_inventory_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_inventory
    ADD CONSTRAINT commercial_inventory_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: commercial_inventory commercial_inventory_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_inventory
    ADD CONSTRAINT commercial_inventory_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: commercial_scenarios commercial_scenarios_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_scenarios
    ADD CONSTRAINT commercial_scenarios_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: commercial_scenarios commercial_scenarios_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_scenarios
    ADD CONSTRAINT commercial_scenarios_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: commercial_weekly_snapshots commercial_weekly_snapshots_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commercial_weekly_snapshots
    ADD CONSTRAINT commercial_weekly_snapshots_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: company_figure_history company_figure_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_figure_history
    ADD CONSTRAINT company_figure_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: company_figures company_figures_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_figures
    ADD CONSTRAINT company_figures_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: company_figures company_figures_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_figures
    ADD CONSTRAINT company_figures_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: company_profile_texts company_profile_texts_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_profile_texts
    ADD CONSTRAINT company_profile_texts_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: company_profile_texts company_profile_texts_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.company_profile_texts
    ADD CONSTRAINT company_profile_texts_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: connected_social_accounts connected_social_accounts_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connected_social_accounts
    ADD CONSTRAINT connected_social_accounts_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: content_campaigns content_campaigns_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_campaigns
    ADD CONSTRAINT content_campaigns_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: content_campaigns content_campaigns_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_campaigns
    ADD CONSTRAINT content_campaigns_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: content_guideline_tokens content_guideline_tokens_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_guideline_tokens
    ADD CONSTRAINT content_guideline_tokens_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: content_guideline_tokens content_guideline_tokens_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_guideline_tokens
    ADD CONSTRAINT content_guideline_tokens_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: content_post_analytics content_post_analytics_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_post_analytics
    ADD CONSTRAINT content_post_analytics_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.content_posts(id) ON DELETE CASCADE;


--
-- Name: content_post_comments content_post_comments_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_post_comments
    ADD CONSTRAINT content_post_comments_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.content_posts(id) ON DELETE CASCADE;


--
-- Name: content_post_comments content_post_comments_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_post_comments
    ADD CONSTRAINT content_post_comments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: content_posts content_posts_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_posts
    ADD CONSTRAINT content_posts_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.content_campaigns(id) ON DELETE CASCADE;


--
-- Name: content_research_messages content_research_messages_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_research_messages
    ADD CONSTRAINT content_research_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.content_research_sessions(id) ON DELETE CASCADE;


--
-- Name: content_research_sessions content_research_sessions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_research_sessions
    ADD CONSTRAINT content_research_sessions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: content_research_sessions content_research_sessions_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.content_research_sessions
    ADD CONSTRAINT content_research_sessions_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: copy_library_bundles copy_library_bundles_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_bundles
    ADD CONSTRAINT copy_library_bundles_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: copy_library_bundles copy_library_bundles_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_bundles
    ADD CONSTRAINT copy_library_bundles_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: copy_library_items copy_library_items_client_bundle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_items
    ADD CONSTRAINT copy_library_items_client_bundle_id_fkey FOREIGN KEY (client_bundle_id) REFERENCES public.copy_library_bundles(id) ON DELETE SET NULL;


--
-- Name: copy_library_items copy_library_items_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_items
    ADD CONSTRAINT copy_library_items_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: copy_library_items copy_library_items_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_items
    ADD CONSTRAINT copy_library_items_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: copy_library_usages copy_library_usages_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_usages
    ADD CONSTRAINT copy_library_usages_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.copy_library_items(id) ON DELETE CASCADE;


--
-- Name: copy_library_versions copy_library_versions_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.copy_library_versions
    ADD CONSTRAINT copy_library_versions_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.copy_library_items(id) ON DELETE CASCADE;


--
-- Name: corporate_allocations corporate_allocations_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_allocations
    ADD CONSTRAINT corporate_allocations_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: corporate_allocations corporate_allocations_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_allocations
    ADD CONSTRAINT corporate_allocations_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: corporate_brand_assets corporate_brand_assets_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_brand_assets
    ADD CONSTRAINT corporate_brand_assets_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: corporate_brand_assets corporate_brand_assets_source_guidelines_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_brand_assets
    ADD CONSTRAINT corporate_brand_assets_source_guidelines_id_fkey FOREIGN KEY (source_guidelines_id) REFERENCES public.corporate_brand_guidelines(id) ON DELETE SET NULL;


--
-- Name: corporate_brand_guidelines corporate_brand_guidelines_superseded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_brand_guidelines
    ADD CONSTRAINT corporate_brand_guidelines_superseded_by_fkey FOREIGN KEY (superseded_by) REFERENCES public.corporate_brand_guidelines(id) ON DELETE SET NULL;


--
-- Name: corporate_brand_guidelines corporate_brand_guidelines_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.corporate_brand_guidelines
    ADD CONSTRAINT corporate_brand_guidelines_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: course_assignments course_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_assignments
    ADD CONSTRAINT course_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: course_assignments course_assignments_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_assignments
    ADD CONSTRAINT course_assignments_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE;


--
-- Name: course_assignments course_assignments_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_assignments
    ADD CONSTRAINT course_assignments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: course_attempts course_attempts_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_attempts
    ADD CONSTRAINT course_attempts_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE;


--
-- Name: course_attempts course_attempts_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_attempts
    ADD CONSTRAINT course_attempts_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: course_completions course_completions_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_completions
    ADD CONSTRAINT course_completions_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE;


--
-- Name: course_completions course_completions_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.course_completions
    ADD CONSTRAINT course_completions_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: courses courses_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: courses courses_suggested_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_suggested_by_id_fkey FOREIGN KEY (suggested_by_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: creative_render_jobs creative_render_jobs_agenda_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creative_render_jobs
    ADD CONSTRAINT creative_render_jobs_agenda_session_id_fkey FOREIGN KEY (agenda_session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE CASCADE;


--
-- Name: creative_render_jobs creative_render_jobs_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creative_render_jobs
    ADD CONSTRAINT creative_render_jobs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: creative_render_jobs creative_render_jobs_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.creative_render_jobs
    ADD CONSTRAINT creative_render_jobs_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: crm_company_event_links crm_company_event_links_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_company_event_links
    ADD CONSTRAINT crm_company_event_links_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.crm_companies(id) ON DELETE CASCADE;


--
-- Name: crm_company_event_links crm_company_event_links_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_company_event_links
    ADD CONSTRAINT crm_company_event_links_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: crm_contact_dne_log crm_contact_dne_log_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_contact_dne_log
    ADD CONSTRAINT crm_contact_dne_log_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.crm_contacts(id) ON DELETE CASCADE;


--
-- Name: crm_contact_event_links crm_contact_event_links_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_contact_event_links
    ADD CONSTRAINT crm_contact_event_links_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.crm_contacts(id) ON DELETE CASCADE;


--
-- Name: crm_contact_event_links crm_contact_event_links_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_contact_event_links
    ADD CONSTRAINT crm_contact_event_links_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: crm_contacts crm_contacts_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_contacts
    ADD CONSTRAINT crm_contacts_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.crm_companies(id) ON DELETE SET NULL;


--
-- Name: crm_properties crm_properties_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.crm_properties
    ADD CONSTRAINT crm_properties_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.crm_property_groups(id) ON DELETE SET NULL;


--
-- Name: doc_types doc_types_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.doc_types
    ADD CONSTRAINT doc_types_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: docuhub_audit_log docuhub_audit_log_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_audit_log
    ADD CONSTRAINT docuhub_audit_log_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: docuhub_audit_log docuhub_audit_log_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_audit_log
    ADD CONSTRAINT docuhub_audit_log_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.docuhub_documents(id) ON DELETE SET NULL;


--
-- Name: docuhub_documents docuhub_documents_deleted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_documents
    ADD CONSTRAINT docuhub_documents_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: docuhub_documents docuhub_documents_doc_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_documents
    ADD CONSTRAINT docuhub_documents_doc_type_id_fkey FOREIGN KEY (doc_type_id) REFERENCES public.doc_types(id) ON DELETE RESTRICT;


--
-- Name: docuhub_documents docuhub_documents_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_documents
    ADD CONSTRAINT docuhub_documents_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: docuhub_documents docuhub_documents_owner_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_documents
    ADD CONSTRAINT docuhub_documents_owner_staff_id_fkey FOREIGN KEY (owner_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: docuhub_documents docuhub_documents_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_documents
    ADD CONSTRAINT docuhub_documents_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: docuhub_documents docuhub_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.docuhub_documents
    ADD CONSTRAINT docuhub_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: documents documents_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: documents documents_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: documents documents_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: documents documents_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: documents documents_superseded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_superseded_by_fkey FOREIGN KEY (superseded_by) REFERENCES public.documents(id) ON DELETE SET NULL;


--
-- Name: documents documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: documents documents_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.bd_workspaces(id) ON DELETE SET NULL;


--
-- Name: email_campaign_recipients email_campaign_recipients_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaign_recipients
    ADD CONSTRAINT email_campaign_recipients_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.email_campaigns(id) ON DELETE CASCADE;


--
-- Name: email_campaign_recipients email_campaign_recipients_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaign_recipients
    ADD CONSTRAINT email_campaign_recipients_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.crm_contacts(id) ON DELETE SET NULL;


--
-- Name: email_campaign_recipients email_campaign_recipients_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaign_recipients
    ADD CONSTRAINT email_campaign_recipients_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE SET NULL;


--
-- Name: email_campaigns email_campaigns_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT email_campaigns_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: email_campaigns email_campaigns_list_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT email_campaigns_list_id_fkey FOREIGN KEY (list_id) REFERENCES public.email_lists(id) ON DELETE SET NULL;


--
-- Name: email_campaigns email_campaigns_owner_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT email_campaigns_owner_staff_id_fkey FOREIGN KEY (owner_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: email_campaigns email_campaigns_sender_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT email_campaigns_sender_staff_id_fkey FOREIGN KEY (sender_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: email_campaigns email_campaigns_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_campaigns
    ADD CONSTRAINT email_campaigns_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.email_templates(id) ON DELETE SET NULL;


--
-- Name: email_lists email_lists_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_lists
    ADD CONSTRAINT email_lists_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: email_log email_log_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_log
    ADD CONSTRAINT email_log_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: email_template_reviews email_template_reviews_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_template_reviews
    ADD CONSTRAINT email_template_reviews_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: email_template_reviews email_template_reviews_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_template_reviews
    ADD CONSTRAINT email_template_reviews_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.email_templates(id) ON DELETE CASCADE;


--
-- Name: email_template_sends email_template_sends_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_template_sends
    ADD CONSTRAINT email_template_sends_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: email_template_sends email_template_sends_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_template_sends
    ADD CONSTRAINT email_template_sends_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.email_templates(id) ON DELETE CASCADE;


--
-- Name: email_templates email_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_templates
    ADD CONSTRAINT email_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: email_templates email_templates_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_templates
    ADD CONSTRAINT email_templates_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: email_templates email_templates_parent_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_templates
    ADD CONSTRAINT email_templates_parent_template_id_fkey FOREIGN KEY (parent_template_id) REFERENCES public.email_templates(id) ON DELETE SET NULL;


--
-- Name: email_templates email_templates_sender_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_templates
    ADD CONSTRAINT email_templates_sender_staff_id_fkey FOREIGN KEY (sender_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: email_templates email_templates_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_templates
    ADD CONSTRAINT email_templates_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_access_assignments event_access_assignments_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_access_assignments
    ADD CONSTRAINT event_access_assignments_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_access_assignments event_access_assignments_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_access_assignments
    ADD CONSTRAINT event_access_assignments_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_access_assignments event_access_assignments_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_access_assignments
    ADD CONSTRAINT event_access_assignments_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.access_roles_catalog(id) ON DELETE CASCADE;


--
-- Name: event_access_assignments event_access_assignments_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_access_assignments
    ADD CONSTRAINT event_access_assignments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: event_agenda event_agenda_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda
    ADD CONSTRAINT event_agenda_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_agenda_rooms event_agenda_rooms_track_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_rooms
    ADD CONSTRAINT event_agenda_rooms_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.event_agenda_tracks(id) ON DELETE CASCADE;


--
-- Name: event_agenda_session_speakers event_agenda_session_speakers_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_session_speakers
    ADD CONSTRAINT event_agenda_session_speakers_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE CASCADE;


--
-- Name: event_agenda_session_speakers event_agenda_session_speakers_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_session_speakers
    ADD CONSTRAINT event_agenda_session_speakers_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: event_agenda_sessions event_agenda_sessions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_sessions
    ADD CONSTRAINT event_agenda_sessions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_agenda_sessions event_agenda_sessions_room_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_sessions
    ADD CONSTRAINT event_agenda_sessions_room_id_fkey FOREIGN KEY (room_id) REFERENCES public.event_agenda_rooms(id) ON DELETE SET NULL;


--
-- Name: event_agenda_sessions event_agenda_sessions_track_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_sessions
    ADD CONSTRAINT event_agenda_sessions_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.event_agenda_tracks(id) ON DELETE SET NULL;


--
-- Name: event_agenda_track_konfhub_links event_agenda_track_konfhub_links_track_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_track_konfhub_links
    ADD CONSTRAINT event_agenda_track_konfhub_links_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.event_agenda_tracks(id) ON DELETE CASCADE;


--
-- Name: event_agenda_tracks event_agenda_tracks_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_agenda_tracks
    ADD CONSTRAINT event_agenda_tracks_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_brand_assets event_brand_assets_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_brand_assets
    ADD CONSTRAINT event_brand_assets_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_brand_guidelines event_brand_guidelines_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_brand_guidelines
    ADD CONSTRAINT event_brand_guidelines_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_briefs event_briefs_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_briefs
    ADD CONSTRAINT event_briefs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_briefs event_briefs_last_edited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_briefs
    ADD CONSTRAINT event_briefs_last_edited_by_fkey FOREIGN KEY (last_edited_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_budget_allocations event_budget_allocations_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_budget_allocations
    ADD CONSTRAINT event_budget_allocations_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.expense_categories(id) ON DELETE CASCADE;


--
-- Name: event_budget_allocations event_budget_allocations_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_budget_allocations
    ADD CONSTRAINT event_budget_allocations_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_budgets event_budgets_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_budgets
    ADD CONSTRAINT event_budgets_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_budgets event_budgets_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_budgets
    ADD CONSTRAINT event_budgets_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_checklist event_checklist_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_checklist
    ADD CONSTRAINT event_checklist_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_checklist event_checklist_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_checklist
    ADD CONSTRAINT event_checklist_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_client_approval_contacts event_client_approval_contacts_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_client_approval_contacts
    ADD CONSTRAINT event_client_approval_contacts_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_compiled_reference event_compiled_reference_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_compiled_reference
    ADD CONSTRAINT event_compiled_reference_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_deals event_deals_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_deals
    ADD CONSTRAINT event_deals_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_deals event_deals_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_deals
    ADD CONSTRAINT event_deals_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.commercial_inventory(id) ON DELETE SET NULL;


--
-- Name: event_deals event_deals_logged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_deals
    ADD CONSTRAINT event_deals_logged_by_fkey FOREIGN KEY (logged_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_delegates event_delegates_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_delegates
    ADD CONSTRAINT event_delegates_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_delegates event_delegates_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_delegates
    ADD CONSTRAINT event_delegates_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_details_field_changes event_details_field_changes_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_details_field_changes
    ADD CONSTRAINT event_details_field_changes_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_details_field_changes event_details_field_changes_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_details_field_changes
    ADD CONSTRAINT event_details_field_changes_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_expenses event_expenses_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_expenses
    ADD CONSTRAINT event_expenses_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_expenses event_expenses_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_expenses
    ADD CONSTRAINT event_expenses_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.expense_categories(id) ON DELETE SET NULL;


--
-- Name: event_expenses event_expenses_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_expenses
    ADD CONSTRAINT event_expenses_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_expenses event_expenses_logged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_expenses
    ADD CONSTRAINT event_expenses_logged_by_fkey FOREIGN KEY (logged_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_form_schemas event_form_schemas_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_form_schemas
    ADD CONSTRAINT event_form_schemas_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_form_schemas event_form_schemas_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_form_schemas
    ADD CONSTRAINT event_form_schemas_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_hubspot_forms event_hubspot_forms_connected_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_hubspot_forms
    ADD CONSTRAINT event_hubspot_forms_connected_by_fkey FOREIGN KEY (connected_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_hubspot_forms event_hubspot_forms_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_hubspot_forms
    ADD CONSTRAINT event_hubspot_forms_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_konfhub_roles event_konfhub_roles_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_konfhub_roles
    ADD CONSTRAINT event_konfhub_roles_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_konfhub_tag_map event_konfhub_tag_map_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_konfhub_tag_map
    ADD CONSTRAINT event_konfhub_tag_map_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_media_days event_media_days_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_media_days
    ADD CONSTRAINT event_media_days_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_messaging_doc_clarifications event_messaging_doc_clarifications_answered_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_clarifications
    ADD CONSTRAINT event_messaging_doc_clarifications_answered_by_fkey FOREIGN KEY (answered_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_messaging_doc_clarifications event_messaging_doc_clarifications_doc_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_clarifications
    ADD CONSTRAINT event_messaging_doc_clarifications_doc_id_fkey FOREIGN KEY (doc_id) REFERENCES public.event_messaging_docs(id) ON DELETE CASCADE;


--
-- Name: event_messaging_doc_edits event_messaging_doc_edits_applied_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_edits
    ADD CONSTRAINT event_messaging_doc_edits_applied_by_fkey FOREIGN KEY (applied_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_messaging_doc_edits event_messaging_doc_edits_doc_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_edits
    ADD CONSTRAINT event_messaging_doc_edits_doc_id_fkey FOREIGN KEY (doc_id) REFERENCES public.event_messaging_docs(id) ON DELETE CASCADE;


--
-- Name: event_messaging_doc_edits event_messaging_doc_edits_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_edits
    ADD CONSTRAINT event_messaging_doc_edits_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_messaging_doc_edits event_messaging_doc_edits_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_doc_edits
    ADD CONSTRAINT event_messaging_doc_edits_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: event_messaging_docs event_messaging_docs_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_docs
    ADD CONSTRAINT event_messaging_docs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_messaging_docs event_messaging_docs_superseded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_docs
    ADD CONSTRAINT event_messaging_docs_superseded_by_fkey FOREIGN KEY (superseded_by) REFERENCES public.event_messaging_docs(id) ON DELETE SET NULL;


--
-- Name: event_messaging_docs event_messaging_docs_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_docs
    ADD CONSTRAINT event_messaging_docs_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: event_messaging_docs event_messaging_docs_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_messaging_docs
    ADD CONSTRAINT event_messaging_docs_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_pr_contacts event_pr_contacts_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_pr_contacts
    ADD CONSTRAINT event_pr_contacts_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_pr_contacts event_pr_contacts_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_pr_contacts
    ADD CONSTRAINT event_pr_contacts_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_pr_contacts event_pr_contacts_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_pr_contacts
    ADD CONSTRAINT event_pr_contacts_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: event_pr_settings event_pr_settings_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_pr_settings
    ADD CONSTRAINT event_pr_settings_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_pr_settings event_pr_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_pr_settings
    ADD CONSTRAINT event_pr_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_properties event_properties_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_properties
    ADD CONSTRAINT event_properties_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_public_figure_approvers event_public_figure_approvers_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_approvers
    ADD CONSTRAINT event_public_figure_approvers_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_public_figure_decisions event_public_figure_decisions_figure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_decisions
    ADD CONSTRAINT event_public_figure_decisions_figure_id_fkey FOREIGN KEY (figure_id) REFERENCES public.event_public_figures(id) ON DELETE CASCADE;


--
-- Name: event_public_figure_decisions event_public_figure_decisions_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_decisions
    ADD CONSTRAINT event_public_figure_decisions_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.event_public_figure_reviews(id) ON DELETE CASCADE;


--
-- Name: event_public_figure_decisions event_public_figure_decisions_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_decisions
    ADD CONSTRAINT event_public_figure_decisions_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.event_public_figure_reviewers(id) ON DELETE CASCADE;


--
-- Name: event_public_figure_reviewers event_public_figure_reviewers_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_reviewers
    ADD CONSTRAINT event_public_figure_reviewers_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.event_public_figure_reviews(id) ON DELETE CASCADE;


--
-- Name: event_public_figure_reviews event_public_figure_reviews_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_reviews
    ADD CONSTRAINT event_public_figure_reviews_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_public_figure_usages event_public_figure_usages_figure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_usages
    ADD CONSTRAINT event_public_figure_usages_figure_id_fkey FOREIGN KEY (figure_id) REFERENCES public.event_public_figures(id) ON DELETE CASCADE;


--
-- Name: event_public_figure_versions event_public_figure_versions_figure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figure_versions
    ADD CONSTRAINT event_public_figure_versions_figure_id_fkey FOREIGN KEY (figure_id) REFERENCES public.event_public_figures(id) ON DELETE CASCADE;


--
-- Name: event_public_figures event_public_figures_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_public_figures
    ADD CONSTRAINT event_public_figures_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_raci_approvals event_raci_approvals_checkpoint_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_approvals
    ADD CONSTRAINT event_raci_approvals_checkpoint_id_fkey FOREIGN KEY (checkpoint_id) REFERENCES public.event_raci_checkpoints(id) ON DELETE CASCADE;


--
-- Name: event_raci_approvals event_raci_approvals_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_approvals
    ADD CONSTRAINT event_raci_approvals_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_raci_approvals event_raci_approvals_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_approvals
    ADD CONSTRAINT event_raci_approvals_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.staff_members(id);


--
-- Name: event_raci_approvals event_raci_approvals_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_approvals
    ADD CONSTRAINT event_raci_approvals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.staff_members(id);


--
-- Name: event_raci_checkpoints event_raci_checkpoints_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_checkpoints
    ADD CONSTRAINT event_raci_checkpoints_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.staff_members(id);


--
-- Name: event_raci_checkpoints event_raci_checkpoints_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_checkpoints
    ADD CONSTRAINT event_raci_checkpoints_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_raci_checkpoints event_raci_checkpoints_master_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_checkpoints
    ADD CONSTRAINT event_raci_checkpoints_master_id_fkey FOREIGN KEY (master_id) REFERENCES public.event_raci_master(id);


--
-- Name: event_raci_config event_raci_config_configured_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_config
    ADD CONSTRAINT event_raci_config_configured_by_fkey FOREIGN KEY (configured_by) REFERENCES public.staff_members(id);


--
-- Name: event_raci_config event_raci_config_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_config
    ADD CONSTRAINT event_raci_config_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_raci_history event_raci_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_history
    ADD CONSTRAINT event_raci_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.staff_members(id);


--
-- Name: event_raci_history event_raci_history_checkpoint_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_history
    ADD CONSTRAINT event_raci_history_checkpoint_id_fkey FOREIGN KEY (checkpoint_id) REFERENCES public.event_raci_checkpoints(id) ON DELETE CASCADE;


--
-- Name: event_raci_history event_raci_history_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_history
    ADD CONSTRAINT event_raci_history_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_raci_overrides event_raci_overrides_checkpoint_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_overrides
    ADD CONSTRAINT event_raci_overrides_checkpoint_id_fkey FOREIGN KEY (checkpoint_id) REFERENCES public.event_raci_checkpoints(id) ON DELETE CASCADE;


--
-- Name: event_raci_overrides event_raci_overrides_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_overrides
    ADD CONSTRAINT event_raci_overrides_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_raci_overrides event_raci_overrides_overridden_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_raci_overrides
    ADD CONSTRAINT event_raci_overrides_overridden_by_fkey FOREIGN KEY (overridden_by) REFERENCES public.staff_members(id);


--
-- Name: event_rule_overrides event_rule_overrides_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_rule_overrides
    ADD CONSTRAINT event_rule_overrides_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_rule_overrides event_rule_overrides_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_rule_overrides
    ADD CONSTRAINT event_rule_overrides_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: event_screen_link_downloads event_screen_link_downloads_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_link_downloads
    ADD CONSTRAINT event_screen_link_downloads_link_id_fkey FOREIGN KEY (link_id) REFERENCES public.event_screen_links(id) ON DELETE CASCADE;


--
-- Name: event_screen_link_downloads event_screen_link_downloads_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_link_downloads
    ADD CONSTRAINT event_screen_link_downloads_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE CASCADE;


--
-- Name: event_screen_links event_screen_links_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_links
    ADD CONSTRAINT event_screen_links_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_screen_links event_screen_links_track_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_links
    ADD CONSTRAINT event_screen_links_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.event_agenda_tracks(id) ON DELETE CASCADE;


--
-- Name: event_screen_sessions event_screen_sessions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_sessions
    ADD CONSTRAINT event_screen_sessions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_screen_sessions event_screen_sessions_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_sessions
    ADD CONSTRAINT event_screen_sessions_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE CASCADE;


--
-- Name: event_screen_settings event_screen_settings_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_settings
    ADD CONSTRAINT event_screen_settings_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_screen_settings event_screen_settings_font_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_screen_settings
    ADD CONSTRAINT event_screen_settings_font_id_fkey FOREIGN KEY (font_id) REFERENCES public.brand_fonts(id) ON DELETE SET NULL;


--
-- Name: event_showcall_cues event_showcall_cues_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_showcall_cues
    ADD CONSTRAINT event_showcall_cues_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_showcall_cues event_showcall_cues_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_showcall_cues
    ADD CONSTRAINT event_showcall_cues_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE SET NULL;


--
-- Name: event_showcall_cues event_showcall_cues_track_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_showcall_cues
    ADD CONSTRAINT event_showcall_cues_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.event_agenda_tracks(id) ON DELETE CASCADE;


--
-- Name: event_sites event_sites_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_sites
    ADD CONSTRAINT event_sites_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_sites event_sites_guidelines_fallback_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_sites
    ADD CONSTRAINT event_sites_guidelines_fallback_event_id_fkey FOREIGN KEY (guidelines_fallback_event_id) REFERENCES public.events(id);


--
-- Name: event_social_accounts event_social_accounts_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_social_accounts
    ADD CONSTRAINT event_social_accounts_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_speakers event_speakers_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_speakers
    ADD CONSTRAINT event_speakers_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_speakers event_speakers_crm_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_speakers
    ADD CONSTRAINT event_speakers_crm_contact_id_fkey FOREIGN KEY (crm_contact_id) REFERENCES public.crm_contacts(id) ON DELETE SET NULL;


--
-- Name: event_speakers event_speakers_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_speakers
    ADD CONSTRAINT event_speakers_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_speakers event_speakers_producer_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_speakers
    ADD CONSTRAINT event_speakers_producer_staff_id_fkey FOREIGN KEY (producer_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_speakers event_speakers_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_speakers
    ADD CONSTRAINT event_speakers_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_sponsors event_sponsors_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_sponsors
    ADD CONSTRAINT event_sponsors_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_sponsors event_sponsors_crm_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_sponsors
    ADD CONSTRAINT event_sponsors_crm_company_id_fkey FOREIGN KEY (crm_company_id) REFERENCES public.crm_companies(id) ON DELETE SET NULL;


--
-- Name: event_sponsors event_sponsors_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_sponsors
    ADD CONSTRAINT event_sponsors_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_sponsors event_sponsors_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_sponsors
    ADD CONSTRAINT event_sponsors_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_staff event_staff_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_staff
    ADD CONSTRAINT event_staff_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_staff event_staff_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_staff
    ADD CONSTRAINT event_staff_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: event_table_screens_live event_table_screens_live_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_table_screens_live
    ADD CONSTRAINT event_table_screens_live_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_team_members event_team_members_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_team_members
    ADD CONSTRAINT event_team_members_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_thumbnail_settings event_thumbnail_settings_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_thumbnail_settings
    ADD CONSTRAINT event_thumbnail_settings_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_travel_settings event_travel_settings_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_travel_settings
    ADD CONSTRAINT event_travel_settings_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_travel_settings event_travel_settings_owner_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_travel_settings
    ADD CONSTRAINT event_travel_settings_owner_staff_id_fkey FOREIGN KEY (owner_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_validation_rules event_validation_rules_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_validation_rules
    ADD CONSTRAINT event_validation_rules_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_validation_rules event_validation_rules_source_clarification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_validation_rules
    ADD CONSTRAINT event_validation_rules_source_clarification_id_fkey FOREIGN KEY (source_clarification_id) REFERENCES public.event_messaging_doc_clarifications(id) ON DELETE SET NULL;


--
-- Name: event_validation_rules event_validation_rules_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_validation_rules
    ADD CONSTRAINT event_validation_rules_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: event_video_kit event_video_kit_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_video_kit
    ADD CONSTRAINT event_video_kit_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_vips event_vips_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_vips
    ADD CONSTRAINT event_vips_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: event_vips event_vips_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_vips
    ADD CONSTRAINT event_vips_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_websites event_websites_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_websites
    ADD CONSTRAINT event_websites_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: event_youtube_channel event_youtube_channel_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_youtube_channel
    ADD CONSTRAINT event_youtube_channel_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.youtube_connections(id) ON DELETE CASCADE;


--
-- Name: event_youtube_channel event_youtube_channel_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.event_youtube_channel
    ADD CONSTRAINT event_youtube_channel_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: events events_bu_head_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_bu_head_id_fkey FOREIGN KEY (bu_head_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_commercial_director_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_commercial_director_id_fkey FOREIGN KEY (commercial_director_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_email_owner_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_email_owner_staff_id_fkey FOREIGN KEY (email_owner_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_event_director_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_event_director_id_fkey FOREIGN KEY (event_director_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_finance_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_finance_owner_id_fkey FOREIGN KEY (finance_owner_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_operations_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_operations_lead_id_fkey FOREIGN KEY (operations_lead_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_sp_coordinator_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_sp_coordinator_staff_id_fkey FOREIGN KEY (sp_coordinator_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: events events_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.events
    ADD CONSTRAINT events_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE SET NULL;


--
-- Name: expense_categories expense_categories_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_categories
    ADD CONSTRAINT expense_categories_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.expense_categories(id) ON DELETE SET NULL;


--
-- Name: expense_claims expense_claims_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_claims
    ADD CONSTRAINT expense_claims_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: expense_claims expense_claims_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_claims
    ADD CONSTRAINT expense_claims_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: expense_claims expense_claims_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.expense_claims
    ADD CONSTRAINT expense_claims_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: feature_activity feature_activity_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feature_activity
    ADD CONSTRAINT feature_activity_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: finance_cost_config finance_cost_config_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finance_cost_config
    ADD CONSTRAINT finance_cost_config_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: finance_work_logs finance_work_logs_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finance_work_logs
    ADD CONSTRAINT finance_work_logs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: finance_work_logs finance_work_logs_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.finance_work_logs
    ADD CONSTRAINT finance_work_logs_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: form_schema_defaults form_schema_defaults_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_schema_defaults
    ADD CONSTRAINT form_schema_defaults_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: fp_approval_rules fp_approval_rules_approver_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_rules
    ADD CONSTRAINT fp_approval_rules_approver_staff_id_fkey FOREIGN KEY (approver_staff_id) REFERENCES public.staff_members(id);


--
-- Name: fp_approval_rules fp_approval_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_rules
    ADD CONSTRAINT fp_approval_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id);


--
-- Name: fp_approval_rules fp_approval_rules_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_rules
    ADD CONSTRAINT fp_approval_rules_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id);


--
-- Name: fp_approval_rules fp_approval_rules_group_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_rules
    ADD CONSTRAINT fp_approval_rules_group_code_fkey FOREIGN KEY (group_code) REFERENCES public.fp_expense_groups(code);


--
-- Name: fp_approval_rules fp_approval_rules_office_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_rules
    ADD CONSTRAINT fp_approval_rules_office_code_fkey FOREIGN KEY (office_code) REFERENCES public.fp_offices(code);


--
-- Name: fp_approval_rules fp_approval_rules_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_rules
    ADD CONSTRAINT fp_approval_rules_type_id_fkey FOREIGN KEY (type_id) REFERENCES public.fp_expense_types(id);


--
-- Name: fp_approval_steps fp_approval_steps_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_steps
    ADD CONSTRAINT fp_approval_steps_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.staff_members(id);


--
-- Name: fp_approval_steps fp_approval_steps_expected_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_steps
    ADD CONSTRAINT fp_approval_steps_expected_id_fkey FOREIGN KEY (expected_id) REFERENCES public.staff_members(id);


--
-- Name: fp_approval_steps fp_approval_steps_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_approval_steps
    ADD CONSTRAINT fp_approval_steps_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.fp_requests(id);


--
-- Name: fp_audit_log fp_audit_log_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_audit_log
    ADD CONSTRAINT fp_audit_log_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.staff_members(id);


--
-- Name: fp_audit_log fp_audit_log_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_audit_log
    ADD CONSTRAINT fp_audit_log_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.fp_requests(id);


--
-- Name: fp_comments fp_comments_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_comments
    ADD CONSTRAINT fp_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.staff_members(id);


--
-- Name: fp_comments fp_comments_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_comments
    ADD CONSTRAINT fp_comments_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.fp_requests(id);


--
-- Name: fp_commitments fp_commitments_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_commitments
    ADD CONSTRAINT fp_commitments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id);


--
-- Name: fp_commitments fp_commitments_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_commitments
    ADD CONSTRAINT fp_commitments_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id);


--
-- Name: fp_documents fp_documents_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_documents
    ADD CONSTRAINT fp_documents_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.fp_requests(id);


--
-- Name: fp_documents fp_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_documents
    ADD CONSTRAINT fp_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.staff_members(id);


--
-- Name: fp_documents fp_documents_voided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_documents
    ADD CONSTRAINT fp_documents_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES public.staff_members(id);


--
-- Name: fp_exchange_rates fp_exchange_rates_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_exchange_rates
    ADD CONSTRAINT fp_exchange_rates_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.staff_members(id);


--
-- Name: fp_expense_types fp_expense_types_group_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_expense_types
    ADD CONSTRAINT fp_expense_types_group_code_fkey FOREIGN KEY (group_code) REFERENCES public.fp_expense_groups(code);


--
-- Name: fp_payment_runs fp_payment_runs_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payment_runs
    ADD CONSTRAINT fp_payment_runs_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.staff_members(id);


--
-- Name: fp_payments fp_payments_paid_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payments
    ADD CONSTRAINT fp_payments_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES public.staff_members(id);


--
-- Name: fp_payments fp_payments_proof_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payments
    ADD CONSTRAINT fp_payments_proof_document_id_fkey FOREIGN KEY (proof_document_id) REFERENCES public.fp_documents(id);


--
-- Name: fp_payments fp_payments_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payments
    ADD CONSTRAINT fp_payments_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.fp_requests(id);


--
-- Name: fp_payments fp_payments_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_payments
    ADD CONSTRAINT fp_payments_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.fp_payment_runs(id);


--
-- Name: fp_requests fp_requests_board_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_board_approved_by_fkey FOREIGN KEY (board_approved_by) REFERENCES public.staff_members(id);


--
-- Name: fp_requests fp_requests_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.fp_commitments(id);


--
-- Name: fp_requests fp_requests_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id);


--
-- Name: fp_requests fp_requests_expense_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_expense_type_id_fkey FOREIGN KEY (expense_type_id) REFERENCES public.fp_expense_types(id);


--
-- Name: fp_requests fp_requests_finance_office_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_finance_office_fkey FOREIGN KEY (finance_office) REFERENCES public.fp_offices(code);


--
-- Name: fp_requests fp_requests_internal_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_internal_approver_id_fkey FOREIGN KEY (internal_approver_id) REFERENCES public.staff_members(id);


--
-- Name: fp_requests fp_requests_office_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_office_code_fkey FOREIGN KEY (office_code) REFERENCES public.fp_offices(code);


--
-- Name: fp_requests fp_requests_payee_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_payee_staff_id_fkey FOREIGN KEY (payee_staff_id) REFERENCES public.staff_members(id);


--
-- Name: fp_requests fp_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.staff_members(id);


--
-- Name: fp_requests fp_requests_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.fp_subscriptions(id);


--
-- Name: fp_requests fp_requests_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id);


--
-- Name: fp_requests fp_requests_waiting_on_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_requests
    ADD CONSTRAINT fp_requests_waiting_on_id_fkey FOREIGN KEY (waiting_on_id) REFERENCES public.staff_members(id);


--
-- Name: fp_role_assignments fp_role_assignments_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_role_assignments
    ADD CONSTRAINT fp_role_assignments_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.staff_members(id);


--
-- Name: fp_role_assignments fp_role_assignments_office_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_role_assignments
    ADD CONSTRAINT fp_role_assignments_office_code_fkey FOREIGN KEY (office_code) REFERENCES public.fp_offices(code);


--
-- Name: fp_role_assignments fp_role_assignments_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_role_assignments
    ADD CONSTRAINT fp_role_assignments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id);


--
-- Name: fp_run_items fp_run_items_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_run_items
    ADD CONSTRAINT fp_run_items_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.fp_requests(id);


--
-- Name: fp_run_items fp_run_items_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_run_items
    ADD CONSTRAINT fp_run_items_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.fp_payment_runs(id);


--
-- Name: fp_subscriptions fp_subscriptions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_subscriptions
    ADD CONSTRAINT fp_subscriptions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id);


--
-- Name: fp_subscriptions fp_subscriptions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_subscriptions
    ADD CONSTRAINT fp_subscriptions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id);


--
-- Name: fp_subscriptions fp_subscriptions_expense_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_subscriptions
    ADD CONSTRAINT fp_subscriptions_expense_type_id_fkey FOREIGN KEY (expense_type_id) REFERENCES public.fp_expense_types(id);


--
-- Name: fp_subscriptions fp_subscriptions_office_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_subscriptions
    ADD CONSTRAINT fp_subscriptions_office_code_fkey FOREIGN KEY (office_code) REFERENCES public.fp_offices(code);


--
-- Name: fp_subscriptions fp_subscriptions_owner_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fp_subscriptions
    ADD CONSTRAINT fp_subscriptions_owner_staff_id_fkey FOREIGN KEY (owner_staff_id) REFERENCES public.staff_members(id);


--
-- Name: github_pr_reviews github_pr_reviews_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.github_pr_reviews
    ADD CONSTRAINT github_pr_reviews_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: global_integration_secrets global_integration_secrets_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_integration_secrets
    ADD CONSTRAINT global_integration_secrets_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: guest_invite_sends guest_invite_sends_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.guest_invite_sends
    ADD CONSTRAINT guest_invite_sends_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: guest_invite_sends guest_invite_sends_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.guest_invite_sends
    ADD CONSTRAINT guest_invite_sends_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: hr_alerts hr_alerts_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hr_alerts
    ADD CONSTRAINT hr_alerts_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: hr_cost_config hr_cost_config_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hr_cost_config
    ADD CONSTRAINT hr_cost_config_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: hr_work_logs hr_work_logs_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hr_work_logs
    ADD CONSTRAINT hr_work_logs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: hr_work_logs hr_work_logs_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hr_work_logs
    ADD CONSTRAINT hr_work_logs_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: hrms_role_access_map hrms_role_access_map_access_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hrms_role_access_map
    ADD CONSTRAINT hrms_role_access_map_access_role_id_fkey FOREIGN KEY (access_role_id) REFERENCES public.access_roles_catalog(id) ON DELETE SET NULL;


--
-- Name: hubspot_form_sync_health hubspot_form_sync_health_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hubspot_form_sync_health
    ADD CONSTRAINT hubspot_form_sync_health_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: interview_rounds interview_rounds_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interview_rounds
    ADD CONSTRAINT interview_rounds_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.candidate_applications(id) ON DELETE CASCADE;


--
-- Name: interview_rounds interview_rounds_interviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interview_rounds
    ADD CONSTRAINT interview_rounds_interviewer_id_fkey FOREIGN KEY (interviewer_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: job_requisitions job_requisitions_hiring_manager_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_requisitions
    ADD CONSTRAINT job_requisitions_hiring_manager_id_fkey FOREIGN KEY (hiring_manager_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: kb_field_registry kb_field_registry_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_field_registry
    ADD CONSTRAINT kb_field_registry_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: kb_field_registry kb_field_registry_triggered_by_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_field_registry
    ADD CONSTRAINT kb_field_registry_triggered_by_document_id_fkey FOREIGN KEY (triggered_by_document_id) REFERENCES public.documents(id) ON DELETE SET NULL;


--
-- Name: kb_gap_sessions kb_gap_sessions_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_gap_sessions
    ADD CONSTRAINT kb_gap_sessions_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE CASCADE;


--
-- Name: kb_gap_sessions kb_gap_sessions_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_gap_sessions
    ADD CONSTRAINT kb_gap_sessions_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: kb_intel_config kb_intel_config_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_config
    ADD CONSTRAINT kb_intel_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: kb_intel_items kb_intel_items_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_items
    ADD CONSTRAINT kb_intel_items_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE SET NULL;


--
-- Name: kb_intel_items kb_intel_items_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_items
    ADD CONSTRAINT kb_intel_items_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: kb_intel_items kb_intel_items_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_items
    ADD CONSTRAINT kb_intel_items_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.kb_intel_sources(id) ON DELETE SET NULL;


--
-- Name: kb_intel_sources kb_intel_sources_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_intel_sources
    ADD CONSTRAINT kb_intel_sources_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: kb_processor_changelog kb_processor_changelog_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_processor_changelog
    ADD CONSTRAINT kb_processor_changelog_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: kb_processor_changelog kb_processor_changelog_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kb_processor_changelog
    ADD CONSTRAINT kb_processor_changelog_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.documents(id) ON DELETE SET NULL;


--
-- Name: login_attempts login_attempts_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_attempts
    ADD CONSTRAINT login_attempts_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id);


--
-- Name: market_intel_companies market_intel_companies_duplicate_of_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_companies
    ADD CONSTRAINT market_intel_companies_duplicate_of_fkey FOREIGN KEY (duplicate_of) REFERENCES public.market_intel_companies(id);


--
-- Name: market_intel_companies market_intel_companies_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_companies
    ADD CONSTRAINT market_intel_companies_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: market_intel_companies market_intel_companies_scan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_companies
    ADD CONSTRAINT market_intel_companies_scan_id_fkey FOREIGN KEY (scan_id) REFERENCES public.market_intel_scans(id) ON DELETE CASCADE;


--
-- Name: market_intel_jobs market_intel_jobs_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_jobs
    ADD CONSTRAINT market_intel_jobs_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: market_intel_scans market_intel_scans_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_scans
    ADD CONSTRAINT market_intel_scans_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: market_intel_scans market_intel_scans_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_scans
    ADD CONSTRAINT market_intel_scans_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.market_intel_jobs(id) ON DELETE SET NULL;


--
-- Name: market_intel_speakers market_intel_speakers_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_speakers
    ADD CONSTRAINT market_intel_speakers_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: market_intel_speakers market_intel_speakers_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_speakers
    ADD CONSTRAINT market_intel_speakers_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.market_intel_jobs(id) ON DELETE SET NULL;


--
-- Name: market_intel_speakers market_intel_speakers_scan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.market_intel_speakers
    ADD CONSTRAINT market_intel_speakers_scan_id_fkey FOREIGN KEY (scan_id) REFERENCES public.market_intel_scans(id) ON DELETE CASCADE;


--
-- Name: media_interest_requests media_interest_requests_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_interest_requests
    ADD CONSTRAINT media_interest_requests_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: media_interest_requests media_interest_requests_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_interest_requests
    ADD CONSTRAINT media_interest_requests_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: media_interest_requests media_interest_requests_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_interest_requests
    ADD CONSTRAINT media_interest_requests_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: memento_batch_items memento_batch_items_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_batch_items
    ADD CONSTRAINT memento_batch_items_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.memento_batches(id) ON DELETE CASCADE;


--
-- Name: memento_batch_items memento_batch_items_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_batch_items
    ADD CONSTRAINT memento_batch_items_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: memento_batches memento_batches_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_batches
    ADD CONSTRAINT memento_batches_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: memento_batches memento_batches_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_batches
    ADD CONSTRAINT memento_batches_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: memento_batches memento_batches_pushed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_batches
    ADD CONSTRAINT memento_batches_pushed_by_fkey FOREIGN KEY (pushed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: memento_dispatches memento_dispatches_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_dispatches
    ADD CONSTRAINT memento_dispatches_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.memento_batches(id) ON DELETE CASCADE;


--
-- Name: memento_dispatches memento_dispatches_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_dispatches
    ADD CONSTRAINT memento_dispatches_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: memento_dispatches memento_dispatches_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_dispatches
    ADD CONSTRAINT memento_dispatches_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: memento_dispatches memento_dispatches_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_dispatches
    ADD CONSTRAINT memento_dispatches_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: memento_dispatches memento_dispatches_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_dispatches
    ADD CONSTRAINT memento_dispatches_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id) ON DELETE SET NULL;


--
-- Name: memento_dispatches memento_dispatches_vendor_response_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.memento_dispatches
    ADD CONSTRAINT memento_dispatches_vendor_response_by_fkey FOREIGN KEY (vendor_response_by) REFERENCES public.ops_vendor_users(id) ON DELETE SET NULL;


--
-- Name: messaging_doc_audit messaging_doc_audit_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.messaging_doc_audit
    ADD CONSTRAINT messaging_doc_audit_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: module_access module_access_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.module_access
    ADD CONSTRAINT module_access_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: module_access module_access_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.module_access
    ADD CONSTRAINT module_access_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.platform_reviews(id) ON DELETE SET NULL;


--
-- Name: notifications notifications_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: onboarding_template_tasks onboarding_template_tasks_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_template_tasks
    ADD CONSTRAINT onboarding_template_tasks_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE SET NULL;


--
-- Name: onboarding_template_tasks onboarding_template_tasks_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_template_tasks
    ADD CONSTRAINT onboarding_template_tasks_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.onboarding_templates(id) ON DELETE CASCADE;


--
-- Name: onboarding_templates onboarding_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.onboarding_templates
    ADD CONSTRAINT onboarding_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: ops_access_audit ops_access_audit_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_access_audit
    ADD CONSTRAINT ops_access_audit_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: ops_access_audit ops_access_audit_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_access_audit
    ADD CONSTRAINT ops_access_audit_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE SET NULL;


--
-- Name: ops_document_reminders ops_document_reminders_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_document_reminders
    ADD CONSTRAINT ops_document_reminders_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: ops_document_reminders ops_document_reminders_producer_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_document_reminders
    ADD CONSTRAINT ops_document_reminders_producer_staff_id_fkey FOREIGN KEY (producer_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: ops_document_reminders ops_document_reminders_sent_by_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_document_reminders
    ADD CONSTRAINT ops_document_reminders_sent_by_staff_id_fkey FOREIGN KEY (sent_by_staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: ops_document_reminders ops_document_reminders_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_document_reminders
    ADD CONSTRAINT ops_document_reminders_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: ops_event_vendors ops_event_vendors_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_event_vendors
    ADD CONSTRAINT ops_event_vendors_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: ops_event_vendors ops_event_vendors_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_event_vendors
    ADD CONSTRAINT ops_event_vendors_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: ops_event_vendors ops_event_vendors_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_event_vendors
    ADD CONSTRAINT ops_event_vendors_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: ops_event_vendors ops_event_vendors_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_event_vendors
    ADD CONSTRAINT ops_event_vendors_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id) ON DELETE CASCADE;


--
-- Name: ops_license_batch_items ops_license_batch_items_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batch_items
    ADD CONSTRAINT ops_license_batch_items_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.ops_license_batches(id) ON DELETE CASCADE;


--
-- Name: ops_license_batch_items ops_license_batch_items_national_id_doc_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batch_items
    ADD CONSTRAINT ops_license_batch_items_national_id_doc_id_fkey FOREIGN KEY (national_id_doc_id) REFERENCES public.speaker_sensitive_documents(id) ON DELETE RESTRICT;


--
-- Name: ops_license_batch_items ops_license_batch_items_passport_doc_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batch_items
    ADD CONSTRAINT ops_license_batch_items_passport_doc_id_fkey FOREIGN KEY (passport_doc_id) REFERENCES public.speaker_sensitive_documents(id) ON DELETE RESTRICT;


--
-- Name: ops_license_batch_items ops_license_batch_items_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batch_items
    ADD CONSTRAINT ops_license_batch_items_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: ops_license_batches ops_license_batches_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: ops_license_batches ops_license_batches_deletion_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_deletion_confirmed_by_fkey FOREIGN KEY (deletion_confirmed_by) REFERENCES public.ops_vendor_users(id) ON DELETE SET NULL;


--
-- Name: ops_license_batches ops_license_batches_download_ack_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_download_ack_user_id_fkey FOREIGN KEY (download_ack_user_id) REFERENCES public.ops_vendor_users(id) ON DELETE SET NULL;


--
-- Name: ops_license_batches ops_license_batches_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: ops_license_batches ops_license_batches_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: ops_license_batches ops_license_batches_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_batches
    ADD CONSTRAINT ops_license_batches_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id) ON DELETE RESTRICT;


--
-- Name: ops_license_file_batches ops_license_file_batches_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_file_batches
    ADD CONSTRAINT ops_license_file_batches_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.ops_license_batches(id) ON DELETE CASCADE;


--
-- Name: ops_license_file_batches ops_license_file_batches_file_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_file_batches
    ADD CONSTRAINT ops_license_file_batches_file_id_fkey FOREIGN KEY (file_id) REFERENCES public.ops_license_files(id) ON DELETE CASCADE;


--
-- Name: ops_license_files ops_license_files_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_files
    ADD CONSTRAINT ops_license_files_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: ops_license_files ops_license_files_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_files
    ADD CONSTRAINT ops_license_files_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: ops_license_files ops_license_files_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_license_files
    ADD CONSTRAINT ops_license_files_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id) ON DELETE RESTRICT;


--
-- Name: ops_section_assignments ops_section_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_section_assignments
    ADD CONSTRAINT ops_section_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: ops_section_assignments ops_section_assignments_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_section_assignments
    ADD CONSTRAINT ops_section_assignments_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: ops_section_assignments ops_section_assignments_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_section_assignments
    ADD CONSTRAINT ops_section_assignments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: ops_section_assignments ops_section_assignments_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_section_assignments
    ADD CONSTRAINT ops_section_assignments_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: ops_vendor_contacts ops_vendor_contacts_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_contacts
    ADD CONSTRAINT ops_vendor_contacts_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id) ON DELETE CASCADE;


--
-- Name: ops_vendor_otps ops_vendor_otps_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_otps
    ADD CONSTRAINT ops_vendor_otps_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.ops_vendor_users(id) ON DELETE CASCADE;


--
-- Name: ops_vendor_sessions ops_vendor_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_sessions
    ADD CONSTRAINT ops_vendor_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.ops_vendor_users(id) ON DELETE CASCADE;


--
-- Name: ops_vendor_terms_acceptances ops_vendor_terms_acceptances_vendor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_terms_acceptances
    ADD CONSTRAINT ops_vendor_terms_acceptances_vendor_user_id_fkey FOREIGN KEY (vendor_user_id) REFERENCES public.ops_vendor_users(id) ON DELETE CASCADE;


--
-- Name: ops_vendor_tokens ops_vendor_tokens_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_tokens
    ADD CONSTRAINT ops_vendor_tokens_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: ops_vendor_tokens ops_vendor_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_tokens
    ADD CONSTRAINT ops_vendor_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.ops_vendor_users(id) ON DELETE CASCADE;


--
-- Name: ops_vendor_users ops_vendor_users_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_users
    ADD CONSTRAINT ops_vendor_users_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.ops_vendor_contacts(id) ON DELETE SET NULL;


--
-- Name: ops_vendor_users ops_vendor_users_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_users
    ADD CONSTRAINT ops_vendor_users_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: ops_vendor_users ops_vendor_users_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendor_users
    ADD CONSTRAINT ops_vendor_users_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.ops_vendors(id) ON DELETE CASCADE;


--
-- Name: ops_vendors ops_vendors_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ops_vendors
    ADD CONSTRAINT ops_vendors_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: overhead_config overhead_config_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.overhead_config
    ADD CONSTRAINT overhead_config_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: overhead_event_allocations overhead_event_allocations_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.overhead_event_allocations
    ADD CONSTRAINT overhead_event_allocations_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: overhead_event_allocations overhead_event_allocations_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.overhead_event_allocations
    ADD CONSTRAINT overhead_event_allocations_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: performance_reviews performance_reviews_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_reviews
    ADD CONSTRAINT performance_reviews_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: performance_reviews performance_reviews_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.performance_reviews
    ADD CONSTRAINT performance_reviews_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: pilot_checklist_items pilot_checklist_items_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pilot_checklist_items
    ADD CONSTRAINT pilot_checklist_items_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.pilot_projects(id) ON DELETE CASCADE;


--
-- Name: pilot_project_members pilot_project_members_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.pilot_project_members
    ADD CONSTRAINT pilot_project_members_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.pilot_projects(id) ON DELETE CASCADE;


--
-- Name: platform_api_access_log platform_api_access_log_token_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_api_access_log
    ADD CONSTRAINT platform_api_access_log_token_id_fkey FOREIGN KEY (token_id) REFERENCES public.platform_api_tokens(id) ON DELETE CASCADE;


--
-- Name: platform_api_tokens platform_api_tokens_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_api_tokens
    ADD CONSTRAINT platform_api_tokens_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id);


--
-- Name: platform_api_tokens platform_api_tokens_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_api_tokens
    ADD CONSTRAINT platform_api_tokens_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.staff_members(id);


--
-- Name: platform_reviews platform_reviews_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_reviews
    ADD CONSTRAINT platform_reviews_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: press_release_versions press_release_versions_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.press_release_versions
    ADD CONSTRAINT press_release_versions_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: press_release_versions press_release_versions_generated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.press_release_versions
    ADD CONSTRAINT press_release_versions_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: press_release_versions press_release_versions_press_release_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.press_release_versions
    ADD CONSTRAINT press_release_versions_press_release_id_fkey FOREIGN KEY (press_release_id) REFERENCES public.press_releases(id) ON DELETE CASCADE;


--
-- Name: press_releases press_releases_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.press_releases
    ADD CONSTRAINT press_releases_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: press_releases press_releases_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.press_releases
    ADD CONSTRAINT press_releases_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: review_comments review_comments_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.review_comments
    ADD CONSTRAINT review_comments_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.platform_reviews(id) ON DELETE CASCADE;


--
-- Name: sd_contact_pipeline sd_contact_pipeline_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_contact_pipeline
    ADD CONSTRAINT sd_contact_pipeline_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.sd_contact_records(id) ON DELETE CASCADE;


--
-- Name: sd_contact_records sd_contact_records_company_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_contact_records
    ADD CONSTRAINT sd_contact_records_company_record_id_fkey FOREIGN KEY (company_record_id) REFERENCES public.sd_company_records(id) ON DELETE SET NULL;


--
-- Name: sd_contact_scores sd_contact_scores_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_contact_scores
    ADD CONSTRAINT sd_contact_scores_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.sd_contact_records(id) ON DELETE CASCADE;


--
-- Name: sd_enrichment_audit sd_enrichment_audit_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_enrichment_audit
    ADD CONSTRAINT sd_enrichment_audit_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.sd_company_records(id) ON DELETE CASCADE;


--
-- Name: sd_enrichment_audit sd_enrichment_audit_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_enrichment_audit
    ADD CONSTRAINT sd_enrichment_audit_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.sd_contact_records(id) ON DELETE CASCADE;


--
-- Name: sd_icp_searches sd_icp_searches_parent_search_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sd_icp_searches
    ADD CONSTRAINT sd_icp_searches_parent_search_id_fkey FOREIGN KEY (parent_search_id) REFERENCES public.sd_icp_searches(id) ON DELETE SET NULL;


--
-- Name: session_lower_thirds session_lower_thirds_agenda_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_lower_thirds
    ADD CONSTRAINT session_lower_thirds_agenda_session_id_fkey FOREIGN KEY (agenda_session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE CASCADE;


--
-- Name: session_lower_thirds session_lower_thirds_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_lower_thirds
    ADD CONSTRAINT session_lower_thirds_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: session_lower_thirds session_lower_thirds_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_lower_thirds
    ADD CONSTRAINT session_lower_thirds_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: session_thumbnails session_thumbnails_agenda_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_thumbnails
    ADD CONSTRAINT session_thumbnails_agenda_session_id_fkey FOREIGN KEY (agenda_session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE CASCADE;


--
-- Name: session_thumbnails session_thumbnails_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_thumbnails
    ADD CONSTRAINT session_thumbnails_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: session_video_approval_recipients session_video_approval_recipients_round_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_approval_recipients
    ADD CONSTRAINT session_video_approval_recipients_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.session_video_approval_rounds(id) ON DELETE CASCADE;


--
-- Name: session_video_approval_rounds session_video_approval_rounds_session_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_approval_rounds
    ADD CONSTRAINT session_video_approval_rounds_session_video_id_fkey FOREIGN KEY (session_video_id) REFERENCES public.session_videos(id) ON DELETE CASCADE;


--
-- Name: session_video_cues session_video_cues_session_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_cues
    ADD CONSTRAINT session_video_cues_session_video_id_fkey FOREIGN KEY (session_video_id) REFERENCES public.session_videos(id) ON DELETE CASCADE;


--
-- Name: session_video_cues session_video_cues_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_cues
    ADD CONSTRAINT session_video_cues_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id);


--
-- Name: session_video_playlist_map session_video_playlist_map_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_playlist_map
    ADD CONSTRAINT session_video_playlist_map_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: session_video_session_playlist session_video_session_playlist_agenda_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_session_playlist
    ADD CONSTRAINT session_video_session_playlist_agenda_session_id_fkey FOREIGN KEY (agenda_session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE CASCADE;


--
-- Name: session_video_session_playlist session_video_session_playlist_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_session_playlist
    ADD CONSTRAINT session_video_session_playlist_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: session_video_settings session_video_settings_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_settings
    ADD CONSTRAINT session_video_settings_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: session_video_shorts session_video_shorts_session_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_shorts
    ADD CONSTRAINT session_video_shorts_session_video_id_fkey FOREIGN KEY (session_video_id) REFERENCES public.session_videos(id) ON DELETE CASCADE;


--
-- Name: session_video_text session_video_text_session_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_text
    ADD CONSTRAINT session_video_text_session_video_id_fkey FOREIGN KEY (session_video_id) REFERENCES public.session_videos(id) ON DELETE CASCADE;


--
-- Name: session_video_transcripts session_video_transcripts_session_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_transcripts
    ADD CONSTRAINT session_video_transcripts_session_video_id_fkey FOREIGN KEY (session_video_id) REFERENCES public.session_videos(id) ON DELETE CASCADE;


--
-- Name: session_video_youtube_links session_video_youtube_links_agenda_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_youtube_links
    ADD CONSTRAINT session_video_youtube_links_agenda_session_id_fkey FOREIGN KEY (agenda_session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE CASCADE;


--
-- Name: session_video_youtube_links session_video_youtube_links_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_video_youtube_links
    ADD CONSTRAINT session_video_youtube_links_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: session_videos session_videos_agenda_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_videos
    ADD CONSTRAINT session_videos_agenda_session_id_fkey FOREIGN KEY (agenda_session_id) REFERENCES public.event_agenda_sessions(id) ON DELETE SET NULL;


--
-- Name: session_videos session_videos_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session_videos
    ADD CONSTRAINT session_videos_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: short_approval_answers short_approval_answers_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_answers
    ADD CONSTRAINT short_approval_answers_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.short_approval_recipients(id) ON DELETE CASCADE;


--
-- Name: short_approval_answers short_approval_answers_short_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_answers
    ADD CONSTRAINT short_approval_answers_short_id_fkey FOREIGN KEY (short_id) REFERENCES public.session_video_shorts(id) ON DELETE CASCADE;


--
-- Name: short_approval_items short_approval_items_round_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_items
    ADD CONSTRAINT short_approval_items_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.short_approval_rounds(id) ON DELETE CASCADE;


--
-- Name: short_approval_items short_approval_items_short_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_items
    ADD CONSTRAINT short_approval_items_short_id_fkey FOREIGN KEY (short_id) REFERENCES public.session_video_shorts(id) ON DELETE CASCADE;


--
-- Name: short_approval_recipients short_approval_recipients_round_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_recipients
    ADD CONSTRAINT short_approval_recipients_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.short_approval_rounds(id) ON DELETE CASCADE;


--
-- Name: short_approval_rounds short_approval_rounds_session_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_approval_rounds
    ADD CONSTRAINT short_approval_rounds_session_video_id_fkey FOREIGN KEY (session_video_id) REFERENCES public.session_videos(id) ON DELETE CASCADE;


--
-- Name: short_jobs short_jobs_short_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_jobs
    ADD CONSTRAINT short_jobs_short_id_fkey FOREIGN KEY (short_id) REFERENCES public.session_video_shorts(id) ON DELETE CASCADE;


--
-- Name: short_publications short_publications_short_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.short_publications
    ADD CONSTRAINT short_publications_short_id_fkey FOREIGN KEY (short_id) REFERENCES public.session_video_shorts(id) ON DELETE CASCADE;


--
-- Name: site_connections site_connections_google_connection_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_connections
    ADD CONSTRAINT site_connections_google_connection_id_fkey FOREIGN KEY (google_connection_id) REFERENCES public.google_connections(id);


--
-- Name: site_connections site_connections_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_connections
    ADD CONSTRAINT site_connections_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.event_sites(id) ON DELETE CASCADE;


--
-- Name: site_directory_listings site_directory_listings_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_directory_listings
    ADD CONSTRAINT site_directory_listings_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.event_sites(id) ON DELETE CASCADE;


--
-- Name: site_health_checks site_health_checks_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_health_checks
    ADD CONSTRAINT site_health_checks_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.event_sites(id) ON DELETE CASCADE;


--
-- Name: speaker_additional_contacts speaker_additional_contacts_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_additional_contacts
    ADD CONSTRAINT speaker_additional_contacts_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_communication_requests speaker_communication_requests_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_communication_requests
    ADD CONSTRAINT speaker_communication_requests_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: speaker_communication_requests speaker_communication_requests_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_communication_requests
    ADD CONSTRAINT speaker_communication_requests_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_communication_requests speaker_communication_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_communication_requests
    ADD CONSTRAINT speaker_communication_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: speaker_communication_requests speaker_communication_requests_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_communication_requests
    ADD CONSTRAINT speaker_communication_requests_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_email_batches speaker_email_batches_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_batches
    ADD CONSTRAINT speaker_email_batches_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_email_drafts speaker_email_drafts_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_drafts
    ADD CONSTRAINT speaker_email_drafts_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_email_sends speaker_email_sends_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_sends
    ADD CONSTRAINT speaker_email_sends_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.speaker_email_batches(id) ON DELETE CASCADE;


--
-- Name: speaker_email_sends speaker_email_sends_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_sends
    ADD CONSTRAINT speaker_email_sends_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_email_sends speaker_email_sends_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_sends
    ADD CONSTRAINT speaker_email_sends_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_email_threads speaker_email_threads_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_email_threads
    ADD CONSTRAINT speaker_email_threads_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_konfhub_registration_jobs speaker_konfhub_registration_jobs_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_konfhub_registration_jobs
    ADD CONSTRAINT speaker_konfhub_registration_jobs_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_konfhub_roles speaker_konfhub_roles_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_konfhub_roles
    ADD CONSTRAINT speaker_konfhub_roles_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_lifecycle_changes speaker_lifecycle_changes_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_lifecycle_changes
    ADD CONSTRAINT speaker_lifecycle_changes_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_lifecycle_changes speaker_lifecycle_changes_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_lifecycle_changes
    ADD CONSTRAINT speaker_lifecycle_changes_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_photo_clean_jobs speaker_photo_clean_jobs_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_photo_clean_jobs
    ADD CONSTRAINT speaker_photo_clean_jobs_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_photo_clean_jobs speaker_photo_clean_jobs_vip_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_photo_clean_jobs
    ADD CONSTRAINT speaker_photo_clean_jobs_vip_id_fkey FOREIGN KEY (vip_id) REFERENCES public.event_vips(id) ON DELETE CASCADE;


--
-- Name: speaker_proposal_approvers speaker_proposal_approvers_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_approvers
    ADD CONSTRAINT speaker_proposal_approvers_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_proposal_batches speaker_proposal_batches_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_batches
    ADD CONSTRAINT speaker_proposal_batches_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_proposal_candidates speaker_proposal_candidates_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_candidates
    ADD CONSTRAINT speaker_proposal_candidates_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.speaker_proposal_batches(id) ON DELETE CASCADE;


--
-- Name: speaker_proposal_candidates speaker_proposal_candidates_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_candidates
    ADD CONSTRAINT speaker_proposal_candidates_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_proposal_candidates speaker_proposal_candidates_track_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_candidates
    ADD CONSTRAINT speaker_proposal_candidates_track_id_fkey FOREIGN KEY (track_id) REFERENCES public.speaker_proposal_tracks(id) ON DELETE SET NULL;


--
-- Name: speaker_proposal_comments speaker_proposal_comments_candidate_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_comments
    ADD CONSTRAINT speaker_proposal_comments_candidate_id_fkey FOREIGN KEY (candidate_id) REFERENCES public.speaker_proposal_candidates(id) ON DELETE CASCADE;


--
-- Name: speaker_proposal_comments speaker_proposal_comments_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_comments
    ADD CONSTRAINT speaker_proposal_comments_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.speaker_proposal_reviewers(id) ON DELETE SET NULL;


--
-- Name: speaker_proposal_decisions speaker_proposal_decisions_candidate_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_decisions
    ADD CONSTRAINT speaker_proposal_decisions_candidate_id_fkey FOREIGN KEY (candidate_id) REFERENCES public.speaker_proposal_candidates(id) ON DELETE CASCADE;


--
-- Name: speaker_proposal_decisions speaker_proposal_decisions_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_decisions
    ADD CONSTRAINT speaker_proposal_decisions_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.speaker_proposal_reviewers(id) ON DELETE SET NULL;


--
-- Name: speaker_proposal_reviewers speaker_proposal_reviewers_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_reviewers
    ADD CONSTRAINT speaker_proposal_reviewers_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.speaker_proposal_batches(id) ON DELETE CASCADE;


--
-- Name: speaker_proposal_tracks speaker_proposal_tracks_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_proposal_tracks
    ADD CONSTRAINT speaker_proposal_tracks_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_sensitive_documents speaker_sensitive_documents_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_sensitive_documents
    ADD CONSTRAINT speaker_sensitive_documents_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_sensitive_documents speaker_sensitive_documents_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_sensitive_documents
    ADD CONSTRAINT speaker_sensitive_documents_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: speaker_sensitive_documents speaker_sensitive_documents_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_sensitive_documents
    ADD CONSTRAINT speaker_sensitive_documents_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: speaker_sensitive_documents speaker_sensitive_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_sensitive_documents
    ADD CONSTRAINT speaker_sensitive_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: speaker_travel speaker_travel_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_travel
    ADD CONSTRAINT speaker_travel_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: speaker_travel_log speaker_travel_log_travel_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_travel_log
    ADD CONSTRAINT speaker_travel_log_travel_id_fkey FOREIGN KEY (travel_id) REFERENCES public.speaker_travel(id) ON DELETE CASCADE;


--
-- Name: speaker_travel speaker_travel_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.speaker_travel
    ADD CONSTRAINT speaker_travel_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE CASCADE;


--
-- Name: staff_assets staff_assets_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_assets
    ADD CONSTRAINT staff_assets_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_attendance staff_attendance_logged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_attendance
    ADD CONSTRAINT staff_attendance_logged_by_fkey FOREIGN KEY (logged_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_attendance staff_attendance_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_attendance
    ADD CONSTRAINT staff_attendance_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_contracts staff_contracts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_contracts
    ADD CONSTRAINT staff_contracts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_contracts staff_contracts_grade_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--



--
-- Name: staff_contracts staff_contracts_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_contracts
    ADD CONSTRAINT staff_contracts_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_employment_history staff_employment_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_employment_history
    ADD CONSTRAINT staff_employment_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_employment_history staff_employment_history_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_employment_history
    ADD CONSTRAINT staff_employment_history_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_hr_documents staff_hr_documents_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_hr_documents
    ADD CONSTRAINT staff_hr_documents_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_hr_documents staff_hr_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_hr_documents
    ADD CONSTRAINT staff_hr_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_leave_balances staff_leave_balances_leave_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_balances
    ADD CONSTRAINT staff_leave_balances_leave_type_id_fkey FOREIGN KEY (leave_type_id) REFERENCES public.leave_types(id) ON DELETE CASCADE;


--
-- Name: staff_leave_balances staff_leave_balances_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_balances
    ADD CONSTRAINT staff_leave_balances_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_leave_requests staff_leave_requests_leave_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_requests
    ADD CONSTRAINT staff_leave_requests_leave_type_id_fkey FOREIGN KEY (leave_type_id) REFERENCES public.leave_types(id) ON DELETE CASCADE;


--
-- Name: staff_leave_requests staff_leave_requests_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_requests
    ADD CONSTRAINT staff_leave_requests_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_leave_requests staff_leave_requests_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_leave_requests
    ADD CONSTRAINT staff_leave_requests_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_members staff_members_manager_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_members
    ADD CONSTRAINT staff_members_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_members staff_members_office_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_members
    ADD CONSTRAINT staff_members_office_id_fkey FOREIGN KEY (office_id) REFERENCES public.offices(id) ON DELETE SET NULL;


--
-- Name: staff_offboarding staff_offboarding_initiated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_offboarding
    ADD CONSTRAINT staff_offboarding_initiated_by_fkey FOREIGN KEY (initiated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_offboarding staff_offboarding_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_offboarding
    ADD CONSTRAINT staff_offboarding_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_offboarding_tasks staff_offboarding_tasks_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_offboarding_tasks
    ADD CONSTRAINT staff_offboarding_tasks_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_offboarding_tasks staff_offboarding_tasks_offboarding_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_offboarding_tasks
    ADD CONSTRAINT staff_offboarding_tasks_offboarding_id_fkey FOREIGN KEY (offboarding_id) REFERENCES public.staff_offboarding(id) ON DELETE CASCADE;


--
-- Name: staff_onboarding staff_onboarding_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding
    ADD CONSTRAINT staff_onboarding_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_onboarding_tasks staff_onboarding_tasks_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding_tasks
    ADD CONSTRAINT staff_onboarding_tasks_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_onboarding_tasks staff_onboarding_tasks_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding_tasks
    ADD CONSTRAINT staff_onboarding_tasks_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE SET NULL;


--
-- Name: staff_onboarding_tasks staff_onboarding_tasks_onboarding_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding_tasks
    ADD CONSTRAINT staff_onboarding_tasks_onboarding_id_fkey FOREIGN KEY (onboarding_id) REFERENCES public.staff_onboarding(id) ON DELETE CASCADE;


--
-- Name: staff_onboarding_tasks staff_onboarding_tasks_template_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding_tasks
    ADD CONSTRAINT staff_onboarding_tasks_template_task_id_fkey FOREIGN KEY (template_task_id) REFERENCES public.onboarding_template_tasks(id) ON DELETE SET NULL;


--
-- Name: staff_onboarding staff_onboarding_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_onboarding
    ADD CONSTRAINT staff_onboarding_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.onboarding_templates(id) ON DELETE SET NULL;


--
-- Name: staff_task_profiles staff_task_profiles_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_task_profiles
    ADD CONSTRAINT staff_task_profiles_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: staff_timesheets staff_timesheets_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: staff_timesheets staff_timesheets_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: staff_timesheets staff_timesheets_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_timesheets
    ADD CONSTRAINT staff_timesheets_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: stakeholder_announcement_sends stakeholder_announcement_sends_announcement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcement_sends
    ADD CONSTRAINT stakeholder_announcement_sends_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES public.stakeholder_announcements(id) ON DELETE CASCADE;


--
-- Name: stakeholder_announcement_sends stakeholder_announcement_sends_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcement_sends
    ADD CONSTRAINT stakeholder_announcement_sends_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcement_sends stakeholder_announcement_sends_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcement_sends
    ADD CONSTRAINT stakeholder_announcement_sends_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.email_templates(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_client_approval_bypassed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_client_approval_bypassed_by_fkey FOREIGN KEY (client_approval_bypassed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: stakeholder_announcements stakeholder_announcements_external_approval_bypassed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_external_approval_bypassed_by_fkey FOREIGN KEY (external_approval_bypassed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_external_notified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_external_notified_by_fkey FOREIGN KEY (external_notified_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_internal_approval_bypassed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_internal_approval_bypassed_by_fkey FOREIGN KEY (internal_approval_bypassed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_internal_notified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_internal_notified_by_fkey FOREIGN KEY (internal_notified_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.event_sponsors(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_scheduled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_scheduled_by_fkey FOREIGN KEY (scheduled_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_speaker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_speaker_id_fkey FOREIGN KEY (speaker_id) REFERENCES public.event_speakers(id) ON DELETE SET NULL;


--
-- Name: stakeholder_announcements stakeholder_announcements_tagging_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_announcements
    ADD CONSTRAINT stakeholder_announcements_tagging_confirmed_by_fkey FOREIGN KEY (tagging_confirmed_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: stakeholder_form_submissions stakeholder_form_submissions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_form_submissions
    ADD CONSTRAINT stakeholder_form_submissions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: stakeholder_form_submissions stakeholder_form_submissions_invite_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_form_submissions
    ADD CONSTRAINT stakeholder_form_submissions_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES public.stakeholder_invites(id) ON DELETE SET NULL;


--
-- Name: stakeholder_invites stakeholder_invites_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_invites
    ADD CONSTRAINT stakeholder_invites_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: stakeholder_invites stakeholder_invites_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_invites
    ADD CONSTRAINT stakeholder_invites_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: stakeholder_invites stakeholder_invites_submission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_invites
    ADD CONSTRAINT stakeholder_invites_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES public.stakeholder_form_submissions(id) ON DELETE SET NULL;


--
-- Name: stakeholder_invites stakeholder_invites_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stakeholder_invites
    ADD CONSTRAINT stakeholder_invites_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.email_templates(id) ON DELETE RESTRICT;


--
-- Name: style_notes style_notes_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.style_notes
    ADD CONSTRAINT style_notes_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: style_notes style_notes_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.style_notes
    ADD CONSTRAINT style_notes_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: task_manager_tasks task_manager_tasks_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_tasks
    ADD CONSTRAINT task_manager_tasks_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: task_manager_tasks task_manager_tasks_assigned_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_tasks
    ADD CONSTRAINT task_manager_tasks_assigned_contact_id_fkey FOREIGN KEY (assigned_contact_id) REFERENCES public.vendor_contacts(id) ON DELETE SET NULL;


--
-- Name: task_manager_tasks task_manager_tasks_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_tasks
    ADD CONSTRAINT task_manager_tasks_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: task_manager_tasks task_manager_tasks_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_tasks
    ADD CONSTRAINT task_manager_tasks_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: task_manager_tasks task_manager_tasks_task_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_tasks
    ADD CONSTRAINT task_manager_tasks_task_type_id_fkey FOREIGN KEY (task_type_id) REFERENCES public.task_manager_task_types(id) ON DELETE SET NULL;


--
-- Name: task_manager_time_logs task_manager_time_logs_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_time_logs
    ADD CONSTRAINT task_manager_time_logs_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: task_manager_time_logs task_manager_time_logs_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.task_manager_time_logs
    ADD CONSTRAINT task_manager_time_logs_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.task_manager_tasks(id) ON DELETE CASCADE;


--
-- Name: template_placeholder_defaults template_placeholder_defaults_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.template_placeholder_defaults
    ADD CONSTRAINT template_placeholder_defaults_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: training_certificates training_certificates_course_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_certificates
    ADD CONSTRAINT training_certificates_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id) ON DELETE CASCADE;


--
-- Name: training_certificates training_certificates_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.training_certificates
    ADD CONSTRAINT training_certificates_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: umbrella_access_assignments umbrella_access_assignments_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.umbrella_access_assignments
    ADD CONSTRAINT umbrella_access_assignments_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: umbrella_access_assignments umbrella_access_assignments_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.umbrella_access_assignments
    ADD CONSTRAINT umbrella_access_assignments_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.access_roles_catalog(id) ON DELETE CASCADE;


--
-- Name: umbrella_access_assignments umbrella_access_assignments_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.umbrella_access_assignments
    ADD CONSTRAINT umbrella_access_assignments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: umbrella_access_assignments umbrella_access_assignments_umbrella_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.umbrella_access_assignments
    ADD CONSTRAINT umbrella_access_assignments_umbrella_id_fkey FOREIGN KEY (umbrella_id) REFERENCES public.event_umbrellas(id) ON DELETE CASCADE;


--
-- Name: vendor_contacts vendor_contacts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_contacts
    ADD CONSTRAINT vendor_contacts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: vendor_contacts vendor_contacts_vendor_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_contacts
    ADD CONSTRAINT vendor_contacts_vendor_staff_id_fkey FOREIGN KEY (vendor_staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: vendor_payments vendor_payments_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_payments
    ADD CONSTRAINT vendor_payments_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: vendor_payments vendor_payments_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.vendor_payments
    ADD CONSTRAINT vendor_payments_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: video_jobs video_jobs_session_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.video_jobs
    ADD CONSTRAINT video_jobs_session_video_id_fkey FOREIGN KEY (session_video_id) REFERENCES public.session_videos(id) ON DELETE CASCADE;


--
-- Name: website_admin_approvers website_admin_approvers_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_approvers
    ADD CONSTRAINT website_admin_approvers_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: website_admin_approvers website_admin_approvers_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_approvers
    ADD CONSTRAINT website_admin_approvers_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: website_admin_approvers website_admin_approvers_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_approvers
    ADD CONSTRAINT website_admin_approvers_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: website_admin_audit website_admin_audit_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_audit
    ADD CONSTRAINT website_admin_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: website_admin_audit website_admin_audit_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_audit
    ADD CONSTRAINT website_admin_audit_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE SET NULL;


--
-- Name: website_admin_recipients website_admin_recipients_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_recipients
    ADD CONSTRAINT website_admin_recipients_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.staff_members(id);


--
-- Name: website_admin_recipients website_admin_recipients_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_recipients
    ADD CONSTRAINT website_admin_recipients_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: website_admin_recipients website_admin_recipients_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_admin_recipients
    ADD CONSTRAINT website_admin_recipients_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: website_content_state website_content_state_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_content_state
    ADD CONSTRAINT website_content_state_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: website_versions website_versions_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_versions
    ADD CONSTRAINT website_versions_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: website_versions website_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_versions
    ADD CONSTRAINT website_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.staff_members(id) ON DELETE SET NULL;


--
-- Name: website_versions website_versions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_versions
    ADD CONSTRAINT website_versions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(id) ON DELETE CASCADE;


--
-- Name: website_versions website_versions_restored_from_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.website_versions
    ADD CONSTRAINT website_versions_restored_from_fkey FOREIGN KEY (restored_from) REFERENCES public.website_versions(id) ON DELETE SET NULL;


--
-- Name: weekly_leaderboard_snapshots weekly_leaderboard_snapshots_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.weekly_leaderboard_snapshots
    ADD CONSTRAINT weekly_leaderboard_snapshots_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.staff_members(id) ON DELETE CASCADE;


--
-- Name: access_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.access_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: access_role_permissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.access_role_permissions ENABLE ROW LEVEL SECURITY;

--
-- Name: access_roles_catalog; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.access_roles_catalog ENABLE ROW LEVEL SECURITY;

--
-- Name: active_drafts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.active_drafts ENABLE ROW LEVEL SECURITY;

--
-- Name: active_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.active_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: alert_recipients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.alert_recipients ENABLE ROW LEVEL SECURITY;

--
-- Name: announcement_approvals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.announcement_approvals ENABLE ROW LEVEL SECURITY;

--
-- Name: announcement_client_approval_cc; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.announcement_client_approval_cc ENABLE ROW LEVEL SECURITY;

--
-- Name: announcement_external_approval_cc; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.announcement_external_approval_cc ENABLE ROW LEVEL SECURITY;

--
-- Name: assistant_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.assistant_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: course_attempts attempts_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY attempts_all ON public.course_attempts USING (true);


--
-- Name: badge_approval_closed_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_approval_closed_links ENABLE ROW LEVEL SECURITY;

--
-- Name: badge_approval_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_approval_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: badge_approval_decisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_approval_decisions ENABLE ROW LEVEL SECURITY;

--
-- Name: badge_approval_recipients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_approval_recipients ENABLE ROW LEVEL SECURITY;

--
-- Name: badge_approval_rounds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_approval_rounds ENABLE ROW LEVEL SECURITY;

--
-- Name: badge_batch_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_batch_items ENABLE ROW LEVEL SECURITY;

--
-- Name: badge_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: badge_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: badge_print_dispatches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.badge_print_dispatches ENABLE ROW LEVEL SECURITY;

--
-- Name: bd_workspace_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bd_workspace_members ENABLE ROW LEVEL SECURITY;

--
-- Name: bd_workspaces; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bd_workspaces ENABLE ROW LEVEL SECURITY;

--
-- Name: bespoke_delegates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bespoke_delegates ENABLE ROW LEVEL SECURITY;

--
-- Name: bespoke_projects; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bespoke_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: bespoke_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.bespoke_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: brand_fonts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.brand_fonts ENABLE ROW LEVEL SECURITY;

--
-- Name: build_log_enriched; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.build_log_enriched ENABLE ROW LEVEL SECURITY;

--
-- Name: build_request_files; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.build_request_files ENABLE ROW LEVEL SECURITY;

--
-- Name: build_request_replies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.build_request_replies ENABLE ROW LEVEL SECURITY;

--
-- Name: build_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.build_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: candidate_applications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.candidate_applications ENABLE ROW LEVEL SECURITY;

--
-- Name: candidate_emails; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.candidate_emails ENABLE ROW LEVEL SECURITY;

--
-- Name: candidates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.candidates ENABLE ROW LEVEL SECURITY;

--
-- Name: canva_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.canva_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: chat_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.chat_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: cleaning_cycle_template_global; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.cleaning_cycle_template_global ENABLE ROW LEVEL SECURITY;

--
-- Name: commercial_adjusted; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commercial_adjusted ENABLE ROW LEVEL SECURITY;

--
-- Name: commercial_approvals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commercial_approvals ENABLE ROW LEVEL SECURITY;

--
-- Name: commercial_inventory; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commercial_inventory ENABLE ROW LEVEL SECURITY;

--
-- Name: commercial_scenarios; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commercial_scenarios ENABLE ROW LEVEL SECURITY;

--
-- Name: commercial_weekly_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.commercial_weekly_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: company_figure_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.company_figure_history ENABLE ROW LEVEL SECURITY;

--
-- Name: company_figures; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.company_figures ENABLE ROW LEVEL SECURITY;

--
-- Name: company_profile_texts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.company_profile_texts ENABLE ROW LEVEL SECURITY;

--
-- Name: course_completions completions_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY completions_all ON public.course_completions USING (true);


--
-- Name: connected_social_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.connected_social_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: content_campaigns; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_campaigns ENABLE ROW LEVEL SECURITY;

--
-- Name: content_guideline_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_guideline_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: content_post_analytics; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_post_analytics ENABLE ROW LEVEL SECURITY;

--
-- Name: content_post_comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_post_comments ENABLE ROW LEVEL SECURITY;

--
-- Name: content_posts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_posts ENABLE ROW LEVEL SECURITY;

--
-- Name: content_research_messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_research_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: content_research_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.content_research_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: copy_library_bundles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.copy_library_bundles ENABLE ROW LEVEL SECURITY;

--
-- Name: copy_library_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.copy_library_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: copy_library_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.copy_library_items ENABLE ROW LEVEL SECURITY;

--
-- Name: copy_library_usages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.copy_library_usages ENABLE ROW LEVEL SECURITY;

--
-- Name: copy_library_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.copy_library_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: corporate_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.corporate_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: corporate_brand_assets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.corporate_brand_assets ENABLE ROW LEVEL SECURITY;

--
-- Name: corporate_brand_guidelines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.corporate_brand_guidelines ENABLE ROW LEVEL SECURITY;

--
-- Name: course_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.course_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: course_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.course_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: course_completions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.course_completions ENABLE ROW LEVEL SECURITY;

--
-- Name: courses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;

--
-- Name: courses courses_admin_write; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY courses_admin_write ON public.courses USING (true);


--
-- Name: courses courses_public_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY courses_public_read ON public.courses FOR SELECT USING ((status = 'published'::text));


--
-- Name: creative_render_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.creative_render_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: credential_rotations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.credential_rotations ENABLE ROW LEVEL SECURITY;

--
-- Name: crm_companies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.crm_companies ENABLE ROW LEVEL SECURITY;

--
-- Name: crm_company_event_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.crm_company_event_links ENABLE ROW LEVEL SECURITY;

--
-- Name: crm_contact_dne_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.crm_contact_dne_log ENABLE ROW LEVEL SECURITY;

--
-- Name: crm_contact_event_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.crm_contact_event_links ENABLE ROW LEVEL SECURITY;

--
-- Name: crm_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.crm_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: crm_properties; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.crm_properties ENABLE ROW LEVEL SECURITY;

--
-- Name: crm_property_groups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.crm_property_groups ENABLE ROW LEVEL SECURITY;

--
-- Name: dept_course_gen_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dept_course_gen_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: doc_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.doc_types ENABLE ROW LEVEL SECURITY;

--
-- Name: docuhub_audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.docuhub_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: docuhub_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.docuhub_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;

--
-- Name: email_campaign_recipients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_campaign_recipients ENABLE ROW LEVEL SECURITY;

--
-- Name: email_campaigns; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_campaigns ENABLE ROW LEVEL SECURITY;

--
-- Name: email_lists; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_lists ENABLE ROW LEVEL SECURITY;

--
-- Name: email_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_log ENABLE ROW LEVEL SECURITY;

--
-- Name: email_mailbox_scans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_mailbox_scans ENABLE ROW LEVEL SECURITY;

--
-- Name: email_template_reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_template_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: email_template_sends; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_template_sends ENABLE ROW LEVEL SECURITY;

--
-- Name: email_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: email_threads; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_threads ENABLE ROW LEVEL SECURITY;

--
-- Name: event_access_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_access_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: event_agenda; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_agenda ENABLE ROW LEVEL SECURITY;

--
-- Name: event_agenda_deleted_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_agenda_deleted_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: event_agenda_rooms; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_agenda_rooms ENABLE ROW LEVEL SECURITY;

--
-- Name: event_agenda_session_speakers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_agenda_session_speakers ENABLE ROW LEVEL SECURITY;

--
-- Name: event_agenda_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_agenda_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: event_agenda_track_konfhub_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_agenda_track_konfhub_links ENABLE ROW LEVEL SECURITY;

--
-- Name: event_agenda_tracks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_agenda_tracks ENABLE ROW LEVEL SECURITY;

--
-- Name: event_brand_assets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_brand_assets ENABLE ROW LEVEL SECURITY;

--
-- Name: event_brand_guidelines; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_brand_guidelines ENABLE ROW LEVEL SECURITY;

--
-- Name: event_briefs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_briefs ENABLE ROW LEVEL SECURITY;

--
-- Name: event_budget_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_budget_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: event_budgets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_budgets ENABLE ROW LEVEL SECURITY;

--
-- Name: event_checklist; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_checklist ENABLE ROW LEVEL SECURITY;

--
-- Name: event_client_approval_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_client_approval_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: event_compiled_reference; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_compiled_reference ENABLE ROW LEVEL SECURITY;

--
-- Name: event_deals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_deals ENABLE ROW LEVEL SECURITY;

--
-- Name: event_delegates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_delegates ENABLE ROW LEVEL SECURITY;

--
-- Name: event_details_field_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_details_field_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: event_expenses; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_expenses ENABLE ROW LEVEL SECURITY;

--
-- Name: event_form_schemas; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_form_schemas ENABLE ROW LEVEL SECURITY;

--
-- Name: event_hubspot_forms; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_hubspot_forms ENABLE ROW LEVEL SECURITY;

--
-- Name: event_konfhub_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_konfhub_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: event_konfhub_tag_map; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_konfhub_tag_map ENABLE ROW LEVEL SECURITY;

--
-- Name: event_media_days; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_media_days ENABLE ROW LEVEL SECURITY;

--
-- Name: event_messaging_doc_clarifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_messaging_doc_clarifications ENABLE ROW LEVEL SECURITY;

--
-- Name: event_messaging_doc_edits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_messaging_doc_edits ENABLE ROW LEVEL SECURITY;

--
-- Name: event_messaging_docs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_messaging_docs ENABLE ROW LEVEL SECURITY;

--
-- Name: event_pr_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_pr_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: event_pr_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_pr_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: event_properties; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_properties ENABLE ROW LEVEL SECURITY;

--
-- Name: event_public_figure_approvers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_public_figure_approvers ENABLE ROW LEVEL SECURITY;

--
-- Name: event_public_figure_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_public_figure_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: event_public_figure_decisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_public_figure_decisions ENABLE ROW LEVEL SECURITY;

--
-- Name: event_public_figure_reviewers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_public_figure_reviewers ENABLE ROW LEVEL SECURITY;

--
-- Name: event_public_figure_reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_public_figure_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: event_public_figure_usages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_public_figure_usages ENABLE ROW LEVEL SECURITY;

--
-- Name: event_public_figure_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_public_figure_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: event_public_figures; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_public_figures ENABLE ROW LEVEL SECURITY;

--
-- Name: event_raci_approvals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_raci_approvals ENABLE ROW LEVEL SECURITY;

--
-- Name: event_raci_checkpoints; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_raci_checkpoints ENABLE ROW LEVEL SECURITY;

--
-- Name: event_raci_config; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_raci_config ENABLE ROW LEVEL SECURITY;

--
-- Name: event_raci_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_raci_history ENABLE ROW LEVEL SECURITY;

--
-- Name: event_raci_master; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_raci_master ENABLE ROW LEVEL SECURITY;

--
-- Name: event_raci_overrides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_raci_overrides ENABLE ROW LEVEL SECURITY;

--
-- Name: event_rule_overrides; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_rule_overrides ENABLE ROW LEVEL SECURITY;

--
-- Name: event_screen_link_downloads; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_screen_link_downloads ENABLE ROW LEVEL SECURITY;

--
-- Name: event_screen_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_screen_links ENABLE ROW LEVEL SECURITY;

--
-- Name: event_screen_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_screen_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: event_screen_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_screen_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: event_showcall_cues; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_showcall_cues ENABLE ROW LEVEL SECURITY;

--
-- Name: event_sites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_sites ENABLE ROW LEVEL SECURITY;

--
-- Name: event_social_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_social_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: event_speakers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_speakers ENABLE ROW LEVEL SECURITY;

--
-- Name: event_sponsors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_sponsors ENABLE ROW LEVEL SECURITY;

--
-- Name: event_staff; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_staff ENABLE ROW LEVEL SECURITY;

--
-- Name: event_table_screens_live; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_table_screens_live ENABLE ROW LEVEL SECURITY;

--
-- Name: event_task_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_task_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: event_team_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_team_members ENABLE ROW LEVEL SECURITY;

--
-- Name: event_thumbnail_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_thumbnail_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: event_travel_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_travel_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: event_umbrellas; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_umbrellas ENABLE ROW LEVEL SECURITY;

--
-- Name: event_validation_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_validation_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: event_video_kit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_video_kit ENABLE ROW LEVEL SECURITY;

--
-- Name: event_vips; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_vips ENABLE ROW LEVEL SECURITY;

--
-- Name: event_websites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_websites ENABLE ROW LEVEL SECURITY;

--
-- Name: event_youtube_channel; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.event_youtube_channel ENABLE ROW LEVEL SECURITY;

--
-- Name: events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_claims; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.expense_claims ENABLE ROW LEVEL SECURITY;

--
-- Name: feature_activity; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.feature_activity ENABLE ROW LEVEL SECURITY;

--
-- Name: finance_cost_config; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.finance_cost_config ENABLE ROW LEVEL SECURITY;

--
-- Name: finance_work_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.finance_work_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: form_schema_defaults; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.form_schema_defaults ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_approval_rules; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_approval_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_approval_steps; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_approval_steps ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_comments ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_commitments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_commitments ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_email_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_email_log ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_exchange_rates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_exchange_rates ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_expense_groups; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_expense_groups ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_expense_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_expense_types ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_offices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_offices ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_payment_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_payment_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_payments ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_role_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_role_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_run_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_run_items ENABLE ROW LEVEL SECURITY;

--
-- Name: fp_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fp_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: github_pr_reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.github_pr_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: global_integration_secrets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.global_integration_secrets ENABLE ROW LEVEL SECURITY;

--
-- Name: google_connections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.google_connections ENABLE ROW LEVEL SECURITY;

--
-- Name: guest_invite_sends; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.guest_invite_sends ENABLE ROW LEVEL SECURITY;

--
-- Name: hr_alerts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hr_alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: hr_cost_config; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hr_cost_config ENABLE ROW LEVEL SECURITY;

--
-- Name: hr_work_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hr_work_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: hrms_role_access_map; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hrms_role_access_map ENABLE ROW LEVEL SECURITY;

--
-- Name: hubspot_form_sync_health; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hubspot_form_sync_health ENABLE ROW LEVEL SECURITY;

--
-- Name: hubspot_webhook_errors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hubspot_webhook_errors ENABLE ROW LEVEL SECURITY;

--
-- Name: intelligence_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.intelligence_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: interview_rounds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.interview_rounds ENABLE ROW LEVEL SECURITY;

--
-- Name: job_requisitions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.job_requisitions ENABLE ROW LEVEL SECURITY;

--
-- Name: kb_field_registry; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kb_field_registry ENABLE ROW LEVEL SECURITY;

--
-- Name: kb_gap_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kb_gap_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: kb_ingest_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kb_ingest_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: kb_intel_config; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kb_intel_config ENABLE ROW LEVEL SECURITY;

--
-- Name: kb_intel_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kb_intel_items ENABLE ROW LEVEL SECURITY;

--
-- Name: kb_intel_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kb_intel_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: kb_intel_sources; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kb_intel_sources ENABLE ROW LEVEL SECURITY;

--
-- Name: kb_processor_changelog; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.kb_processor_changelog ENABLE ROW LEVEL SECURITY;

--
-- Name: leave_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.leave_types ENABLE ROW LEVEL SECURITY;

--
-- Name: login_attempts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.login_attempts ENABLE ROW LEVEL SECURITY;

--
-- Name: market_intel_companies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.market_intel_companies ENABLE ROW LEVEL SECURITY;

--
-- Name: market_intel_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.market_intel_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: market_intel_scans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.market_intel_scans ENABLE ROW LEVEL SECURITY;

--
-- Name: market_intel_speakers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.market_intel_speakers ENABLE ROW LEVEL SECURITY;

--
-- Name: media_interest_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media_interest_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: memento_batch_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.memento_batch_items ENABLE ROW LEVEL SECURITY;

--
-- Name: memento_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.memento_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: memento_dispatches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.memento_dispatches ENABLE ROW LEVEL SECURITY;

--
-- Name: messaging_doc_audit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.messaging_doc_audit ENABLE ROW LEVEL SECURITY;

--
-- Name: module_access; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.module_access ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: offices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.offices ENABLE ROW LEVEL SECURITY;

--
-- Name: onboarding_template_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.onboarding_template_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: onboarding_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.onboarding_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_access_audit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_access_audit ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_document_reminders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_document_reminders ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_event_vendors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_event_vendors ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_license_batch_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_license_batch_items ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_license_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_license_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_license_file_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_license_file_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_license_files; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_license_files ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_section_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_section_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_vendor_auth_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_vendor_auth_events ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_vendor_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_vendor_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_vendor_otps; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_vendor_otps ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_vendor_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_vendor_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_vendor_terms_acceptances; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_vendor_terms_acceptances ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_vendor_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_vendor_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_vendor_users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_vendor_users ENABLE ROW LEVEL SECURITY;

--
-- Name: ops_vendors; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ops_vendors ENABLE ROW LEVEL SECURITY;

--
-- Name: overhead_config; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.overhead_config ENABLE ROW LEVEL SECURITY;

--
-- Name: overhead_event_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.overhead_event_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: performance_reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.performance_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: pilot_checklist_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pilot_checklist_items ENABLE ROW LEVEL SECURITY;

--
-- Name: pilot_project_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pilot_project_members ENABLE ROW LEVEL SECURITY;

--
-- Name: pilot_projects; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.pilot_projects ENABLE ROW LEVEL SECURITY;

--
-- Name: platform_api_access_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.platform_api_access_log ENABLE ROW LEVEL SECURITY;

--
-- Name: platform_api_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.platform_api_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: platform_docs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.platform_docs ENABLE ROW LEVEL SECURITY;

--
-- Name: platform_reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.platform_reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: press_release_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.press_release_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: press_releases; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.press_releases ENABLE ROW LEVEL SECURITY;

--
-- Name: expense_categories public read expense_categories; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "public read expense_categories" ON public.expense_categories FOR SELECT USING (true);


--
-- Name: finance_cost_config public read finance_cost_config; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "public read finance_cost_config" ON public.finance_cost_config FOR SELECT USING (true);


--
-- Name: finance_work_logs public read finance_work_logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "public read finance_work_logs" ON public.finance_work_logs FOR SELECT USING (true);


--
-- Name: hr_cost_config public read hr_cost_config; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "public read hr_cost_config" ON public.hr_cost_config FOR SELECT USING (true);


--
-- Name: hr_work_logs public read hr_work_logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "public read hr_work_logs" ON public.hr_work_logs FOR SELECT USING (true);


--
-- Name: leave_types public read leave_types; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "public read leave_types" ON public.leave_types FOR SELECT USING (true);


--
-- Name: review_comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.review_comments ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_company_records; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_company_records ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_contact_pipeline; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_contact_pipeline ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_contact_records; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_contact_records ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_contact_scores; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_contact_scores ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_enrichment_audit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_enrichment_audit ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_extractions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_extractions ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_icp_searches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_icp_searches ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_lookup_limits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_lookup_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_lookup_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_lookup_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_properties; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_properties ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_saved_audiences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_saved_audiences ENABLE ROW LEVEL SECURITY;

--
-- Name: sd_tool_status; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sd_tool_status ENABLE ROW LEVEL SECURITY;

--
-- Name: session_lower_thirds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_lower_thirds ENABLE ROW LEVEL SECURITY;

--
-- Name: session_thumbnail_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_thumbnail_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: session_thumbnails; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_thumbnails ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_approval_recipients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_approval_recipients ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_approval_rounds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_approval_rounds ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_cues; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_cues ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_playlist_map; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_playlist_map ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_session_playlist; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_session_playlist ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_shorts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_shorts ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_text; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_text ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_transcripts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_transcripts ENABLE ROW LEVEL SECURITY;

--
-- Name: session_video_youtube_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_video_youtube_links ENABLE ROW LEVEL SECURITY;

--
-- Name: session_videos; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.session_videos ENABLE ROW LEVEL SECURITY;

--
-- Name: short_approval_answers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.short_approval_answers ENABLE ROW LEVEL SECURITY;

--
-- Name: short_approval_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.short_approval_items ENABLE ROW LEVEL SECURITY;

--
-- Name: short_approval_recipients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.short_approval_recipients ENABLE ROW LEVEL SECURITY;

--
-- Name: short_approval_rounds; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.short_approval_rounds ENABLE ROW LEVEL SECURITY;

--
-- Name: short_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.short_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: short_publications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.short_publications ENABLE ROW LEVEL SECURITY;

--
-- Name: site_connections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.site_connections ENABLE ROW LEVEL SECURITY;

--
-- Name: site_directory_listings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.site_directory_listings ENABLE ROW LEVEL SECURITY;

--
-- Name: site_health_checks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.site_health_checks ENABLE ROW LEVEL SECURITY;

--
-- Name: site_templates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.site_templates ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_additional_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_additional_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_communication_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_communication_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_email_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_email_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_email_drafts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_email_drafts ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_email_sends; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_email_sends ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_email_threads; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_email_threads ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_konfhub_registration_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_konfhub_registration_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_konfhub_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_konfhub_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_lifecycle_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_lifecycle_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_photo_clean_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_photo_clean_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_proposal_approvers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_proposal_approvers ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_proposal_batches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_proposal_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_proposal_candidates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_proposal_candidates ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_proposal_comments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_proposal_comments ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_proposal_decisions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_proposal_decisions ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_proposal_reviewers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_proposal_reviewers ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_proposal_tracks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_proposal_tracks ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_sensitive_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_sensitive_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_travel; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_travel ENABLE ROW LEVEL SECURITY;

--
-- Name: speaker_travel_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.speaker_travel_log ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_assets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_assets ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_attendance; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_contracts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_contracts ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_employment_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_employment_history ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_hr_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_hr_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_leave_balances; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_leave_balances ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_leave_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_leave_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_offboarding; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_offboarding ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_offboarding_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_offboarding_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_onboarding; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_onboarding ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_onboarding_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_onboarding_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_task_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_task_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_timesheets; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_timesheets ENABLE ROW LEVEL SECURITY;

--
-- Name: stakeholder_announcement_sends; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stakeholder_announcement_sends ENABLE ROW LEVEL SECURITY;

--
-- Name: stakeholder_announcements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stakeholder_announcements ENABLE ROW LEVEL SECURITY;

--
-- Name: stakeholder_form_submissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stakeholder_form_submissions ENABLE ROW LEVEL SECURITY;

--
-- Name: stakeholder_invites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.stakeholder_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: style_note_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.style_note_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: style_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.style_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: task_manager_task_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.task_manager_task_types ENABLE ROW LEVEL SECURITY;

--
-- Name: task_manager_tasks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.task_manager_tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: task_manager_time_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.task_manager_time_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: template_placeholder_defaults; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.template_placeholder_defaults ENABLE ROW LEVEL SECURITY;

--
-- Name: site_templates templates_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY templates_read ON public.site_templates FOR SELECT USING (true);


--
-- Name: site_templates templates_write; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY templates_write ON public.site_templates USING ((EXISTS ( SELECT 1
   FROM public.staff_members
  WHERE ((staff_members.email = (( SELECT users.email
           FROM auth.users
          WHERE (users.id = auth.uid())))::text) AND (staff_members.role = 'super_admin'::text)))));


--
-- Name: training_certificates; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.training_certificates ENABLE ROW LEVEL SECURITY;

--
-- Name: umbrella_access_assignments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.umbrella_access_assignments ENABLE ROW LEVEL SECURITY;

--
-- Name: validation_rule_changes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.validation_rule_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: vendor_contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vendor_contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: vendor_payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.vendor_payments ENABLE ROW LEVEL SECURITY;

--
-- Name: video_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.video_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: website_admin_approvers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.website_admin_approvers ENABLE ROW LEVEL SECURITY;

--
-- Name: website_admin_audit; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.website_admin_audit ENABLE ROW LEVEL SECURITY;

--
-- Name: website_admin_recipients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.website_admin_recipients ENABLE ROW LEVEL SECURITY;

--
-- Name: website_content_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.website_content_state ENABLE ROW LEVEL SECURITY;

--
-- Name: website_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.website_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: weekly_leaderboard_snapshots; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.weekly_leaderboard_snapshots ENABLE ROW LEVEL SECURITY;

--
-- Name: youtube_connections; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.youtube_connections ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--



-- Fixed reference lists (offices, expense groups and types)
--
-- PostgreSQL database dump
--


-- Dumped from database version 17.6
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: fp_expense_groups; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.fp_expense_groups (code, name, kind, sort_order) FROM stdin;
venue_production	Venue and production	event	1
hospitality	Hospitality	event	2
speakers_guests	Speakers and guests	event	3
marketing	Marketing	event	4
print_signage	Print and signage	event	5
event_staffing	Event staffing	event	6
event_tech	Event tech	event	7
government_permits	Government and permits	event	8
sales_costs	Sales costs	event	9
staff_travel	Staff travel for events	event	10
premises	Premises	overhead	11
software_subs	Software and subscriptions	overhead	12
professional	Professional services	overhead	13
office_admin	Office and admin	overhead	14
people_costs	People costs (non-salary)	overhead	15
bank_charges	Bank and finance charges	overhead	16
business_dev	Business development	overhead	17
\.


--
-- Data for Name: fp_expense_types; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.fp_expense_types (id, group_code, name, active, sort_order, created_at) FROM stdin;
59a2be73-963e-49d1-91fb-678ca3cb79d3	venue_production	Venue hire	t	1	2026-12-13 14:29:49.096821+00
18b58a26-e605-4a7b-975f-3e792c1e1e80	venue_production	Stage, AV and lighting	t	2	2026-12-13 14:29:49.096821+00
bbd1d265-cca1-4ca5-9fcf-6263124d54ed	venue_production	Exhibition build and booths	t	3	2026-12-13 14:29:49.096821+00
2eba44cc-d2cc-4861-b274-2163d97e2c5a	venue_production	Furniture and décor	t	4	2026-12-13 14:29:49.096821+00
c4bd930d-aa7e-4b0a-89db-f2b30675d755	venue_production	Venue services (power, internet, security, cleaning)	t	5	2026-12-13 14:29:49.096821+00
44ff2998-0ff0-40e8-9e6f-248cdbcd4d86	hospitality	Catering	t	1	2026-12-13 14:29:49.096821+00
636e9d2c-1387-4582-a335-31799eef946d	hospitality	VIP and speaker hospitality	t	2	2026-12-13 14:29:49.096821+00
35933248-1799-4c0b-af4f-f2ee5a32c6c8	hospitality	Gifts	t	3	2026-12-13 14:29:49.096821+00
e28e807a-4c21-4e04-94cf-52d886319003	hospitality	Awards and trophies	t	4	2026-12-13 14:29:49.096821+00
f7a14f20-bbe9-4a83-a54a-c25749dc57e2	speakers_guests	Flights	t	1	2026-12-13 14:29:49.096821+00
b2662678-25db-4c97-a28a-57bd72b15cec	speakers_guests	Hotels	t	2	2026-12-13 14:29:49.096821+00
c6c0f2a7-046b-40b7-8e94-1939cb0219a7	speakers_guests	Ground transport	t	3	2026-12-13 14:29:49.096821+00
3b088848-d975-48db-814c-652d5763edca	speakers_guests	Visas	t	4	2026-12-13 14:29:49.096821+00
e8ab3e34-ef03-454a-9e9a-069ab4ff69fd	speakers_guests	Speaker fees	t	5	2026-12-13 14:29:49.096821+00
2e01f9c6-53dc-4ded-b030-055da750b7ab	marketing	Paid ads	t	1	2026-12-13 14:29:49.096821+00
d3bdf7b9-deda-4913-8473-bd827146bcb3	marketing	Creative and design agencies	t	2	2026-12-13 14:29:49.096821+00
1a4a253c-0694-4606-b22c-8e57e144da3f	marketing	PR and media	t	3	2026-12-13 14:29:49.096821+00
2a5e92c6-412b-4475-aafb-e37d5af8410f	marketing	Video and photography	t	4	2026-12-13 14:29:49.096821+00
fa80100d-abe8-47f8-9c01-9ec10c1b2a9b	marketing	Data and email lists	t	5	2026-12-13 14:29:49.096821+00
5a3a7219-3624-4d36-a890-78d8853a6cc1	marketing	Merchandise	t	6	2026-12-13 14:29:49.096821+00
84f67287-2cfe-4ebf-9a95-7018ec9d9ab1	print_signage	Banners and signage	t	1	2026-12-13 14:29:49.096821+00
97f970f6-7f5d-4ea4-9c04-e81ab8754c82	print_signage	Badges	t	2	2026-12-13 14:29:49.096821+00
ba5901a8-8396-40a2-86da-83768001c664	print_signage	Printed collateral	t	3	2026-12-13 14:29:49.096821+00
4cfdfc99-8151-4902-848e-80cf648a2ab5	event_staffing	Freelancers	t	1	2026-12-13 14:29:49.096821+00
afb2a1bc-15d8-4ee1-9976-850d08d39411	event_staffing	Hosts and emcees	t	2	2026-12-13 14:29:49.096821+00
5d796f31-c540-467b-8dc1-91c04b224b67	event_staffing	Temporary staff	t	3	2026-12-13 14:29:49.096821+00
30777c5e-42e4-4328-9a4c-bf9f7018ae4f	event_tech	Ticketing and registration	t	1	2026-12-13 14:29:49.096821+00
d1d5fbf1-0974-47ae-a0a1-bcfccce7b7ed	event_tech	Event app	t	2	2026-12-13 14:29:49.096821+00
eb11687b-c546-4454-b569-216d76482273	event_tech	Badge systems	t	3	2026-12-13 14:29:49.096821+00
4a5f7f69-b4b8-4c01-9ad2-106997ff1bbe	government_permits	Licences	t	1	2026-12-13 14:29:49.096821+00
cf786179-7588-48b1-9952-43971b00576d	government_permits	Permits	t	2	2026-12-13 14:29:49.096821+00
62bd7b2b-915e-4278-a3f6-6b7c7fed1a7e	government_permits	Local event fees	t	3	2026-12-13 14:29:49.096821+00
1088c480-778b-4bec-95cb-08d979be4741	sales_costs	Agent and partner commissions	t	1	2026-12-13 14:29:49.096821+00
fe2e1aa7-e475-461e-a0b2-8748bc24435c	staff_travel	Flights	t	1	2026-12-13 14:29:49.096821+00
459c1e65-6c8b-428e-9a4d-de082233229a	staff_travel	Hotels	t	2	2026-12-13 14:29:49.096821+00
437d38ca-b617-49ee-ae9a-dfa4a4896a87	staff_travel	Per diems	t	3	2026-12-13 14:29:49.096821+00
4c08d8b2-7e5f-443f-ba5b-a23d21a2fd68	premises	Rent	t	1	2026-12-13 14:29:49.096821+00
c30cc1c8-57d8-4f3c-9389-0dc10a632bb8	premises	Utilities	t	2	2026-12-13 14:29:49.096821+00
08decb0b-6921-446f-9b5d-976c635a6679	premises	Maintenance	t	3	2026-12-13 14:29:49.096821+00
9c9ea183-84d3-4eef-a315-b0f507e42e79	premises	Housekeeping	t	4	2026-12-13 14:29:49.096821+00
1b801e27-037b-4186-9a35-f3950f7180d3	software_subs	Software and subscriptions (general)	t	1	2026-12-13 14:29:49.096821+00
40ce118a-85a7-4b1f-835e-07b1dc84fb15	professional	Accounting	t	1	2026-12-13 14:29:49.096821+00
128ea7cc-8846-41e3-958b-2181de42d918	professional	Legal	t	2	2026-12-13 14:29:49.096821+00
b3b80d08-07ef-4b50-971f-4abf25201e07	professional	Audit	t	3	2026-12-13 14:29:49.096821+00
e8348ccb-01b4-4835-aa75-c6bd212c66ea	professional	Consultants	t	4	2026-12-13 14:29:49.096821+00
c344b355-0ef9-421a-9d43-96a9ac079152	professional	Recruitment	t	5	2026-12-13 14:29:49.096821+00
cb2ef84f-35e9-40bf-8ef7-39f989ce4b41	office_admin	Supplies	t	1	2026-12-13 14:29:49.096821+00
9c8d7143-b89d-4121-9019-fd012d628cf1	office_admin	Courier	t	2	2026-12-13 14:29:49.096821+00
a01f7441-be65-45d2-b89f-51142e80e203	office_admin	Phone and internet	t	3	2026-12-13 14:29:49.096821+00
c0611bae-d16e-4c5d-8bd7-c10ce69d1a68	people_costs	Training	t	1	2026-12-13 14:29:49.096821+00
81139162-8028-42be-adbf-e69d32522e38	people_costs	Staff welfare	t	2	2026-12-13 14:29:49.096821+00
33d7cf1f-8a37-41c0-bcee-f9a1c938d510	people_costs	Team events	t	3	2026-12-13 14:29:49.096821+00
f512ce56-1a6b-42c9-8235-7f81395f9276	people_costs	Gym reimbursements	t	4	2026-12-13 14:29:49.096821+00
8269661c-e3d1-4970-b697-44420df4766f	people_costs	Insurance	t	5	2026-12-13 14:29:49.096821+00
1d91be11-f2bc-44b1-97cc-08c38628b65b	bank_charges	Bank fees	t	1	2026-12-13 14:29:49.096821+00
95f27da0-557d-4447-802f-5bf6fe9f3236	bank_charges	Currency conversion losses	t	2	2026-12-13 14:29:49.096821+00
a98efb9b-737b-4b17-aa07-7bf0de7f3037	business_dev	Non-event travel	t	1	2026-12-13 14:29:49.096821+00
e33c09b6-2aef-4fb8-810b-7b4eac4cc51c	business_dev	Client entertainment	t	2	2026-12-13 14:29:49.096821+00
a6b0ccfe-194d-4b39-8182-3b38324584a7	marketing	ZZ TEST type	f	100	2026-12-13 16:00:04.408765+00
\.


--
-- Data for Name: fp_offices; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.fp_offices (code, name, active, sort_order) FROM stdin;
manipal	Manipal	t	1
bangalore	Bengaluru	t	2
mangalore	Mangaluru	t	3
dubai	Dubai	t	4
zztest	ZZ TEST office	f	100
\.


--
-- PostgreSQL database dump complete
--


-- ─────────────────────────────────────────────────────────────────────────────
-- FINANCE PORTAL — Release 1b budgets  (docs/build_suggestions/finance-portal.md, section 3.6)
--
-- Safe to run twice. Same rules as finance_portal_01_core.sql: row-level security ON with no policies,
-- nothing can be deleted (a budget line is set to 0, never removed), every change is written to fp_audit_log by the app.
--
-- One "budget set" = one set of lines:
--   · scope 'event'     one per event. Total comes from the Staff Portal (events.sp_budget). Budget owners enter the
--                       breakdown per expense type and expected month; finance reviews it. No Board step (the total was
--                       already approved in the Staff Portal).
--   · scope 'office'    one per office per calendar year, entered by a finance admin, approved once a year by the Board.
--   · scope 'corporate' one per calendar year, same flow.
-- Revisions of an approved set keep the original: each line keeps original_amount (the first approved figure), amount
-- (the current approved figure) and proposed_amount (a revision waiting for the Board).
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS fp_budget_sets (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope            TEXT NOT NULL CHECK (scope IN ('event','office','corporate')),
  event_id         UUID REFERENCES events(id),
  office_code      TEXT REFERENCES fp_offices(code),
  year             INT,
  currency         TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','reviewed','awaiting_board','approved','rejected')),
  revision_pending BOOLEAN NOT NULL DEFAULT false,      -- an approved set with changes waiting for the Board
  revision_reason  TEXT,
  submitted_by     UUID REFERENCES staff_members(id),
  submitted_at     TIMESTAMPTZ,
  reviewed_by      UUID REFERENCES staff_members(id),   -- finance review of an event breakdown
  reviewed_at      TIMESTAMPTZ,
  approved_by      UUID REFERENCES staff_members(id),   -- Board (office / corporate)
  approved_at      TIMESTAMPTZ,
  created_by       UUID REFERENCES staff_members(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (scope <> 'event'     OR event_id IS NOT NULL),
  CHECK (scope <> 'office'    OR (office_code IS NOT NULL AND year IS NOT NULL)),
  CHECK (scope <> 'corporate' OR year IS NOT NULL),
  CHECK (scope = 'event' OR status IN ('draft','awaiting_board','approved','rejected')),
  CHECK (scope <> 'event' OR status IN ('draft','submitted','reviewed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS fp_budget_sets_event_uq     ON fp_budget_sets (event_id) WHERE scope = 'event';
CREATE UNIQUE INDEX IF NOT EXISTS fp_budget_sets_office_uq    ON fp_budget_sets (office_code, year) WHERE scope = 'office';
CREATE UNIQUE INDEX IF NOT EXISTS fp_budget_sets_corporate_uq ON fp_budget_sets (year) WHERE scope = 'corporate';

CREATE TABLE IF NOT EXISTS fp_budget_lines (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  set_id           UUID NOT NULL REFERENCES fp_budget_sets(id),
  expense_type_id  UUID NOT NULL REFERENCES fp_expense_types(id),
  period           DATE NOT NULL CHECK (EXTRACT(DAY FROM period) = 1),   -- the month it is expected to be spent
  amount           NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),   -- the current figure (approved, for office/corporate)
  original_amount  NUMERIC(14,2) CHECK (original_amount >= 0),            -- the first approved figure, kept forever
  proposed_amount  NUMERIC(14,2) CHECK (proposed_amount >= 0),            -- a revision waiting for the Board
  note             TEXT,
  updated_by       UUID REFERENCES staff_members(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (set_id, expense_type_id, period)
);
CREATE INDEX IF NOT EXISTS fp_budget_lines_set ON fp_budget_lines (set_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['fp_budget_sets','fp_budget_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION fp_block_delete()', t || '_no_delete', t);
  END LOOP;
END $$;
