-- =========================================================================
-- LifeTrace - Supabase PostgreSQL Schema & Row Level Security (RLS) Setup
-- Run this in your Supabase SQL Editor (Dashboard -> SQL Editor -> New Query)
-- =========================================================================

-- 1. Create files table in Supabase PostgreSQL
CREATE TABLE IF NOT EXISTS public.lifetrace_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    original_filename TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size BIGINT NOT NULL,
    user_description TEXT DEFAULT '',
    extracted_text TEXT DEFAULT '',
    tags JSONB DEFAULT '[]'::jsonb,
    embedding JSONB DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

-- 2. Performance indexes
CREATE INDEX IF NOT EXISTS idx_lifetrace_files_user ON public.lifetrace_files(user_id);
CREATE INDEX IF NOT EXISTS idx_lifetrace_files_created ON public.lifetrace_files(created_at DESC);

-- 3. Enable Row Level Security (RLS)
ALTER TABLE public.lifetrace_files ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies: Multi-device, privacy-preserving, account-level isolation

-- A. SELECT: Users can only query and view their own files
CREATE POLICY "Users can only select their own files"
    ON public.lifetrace_files
    FOR SELECT
    USING (auth.uid() = user_id);

-- B. INSERT: Users can only upload and insert records for their own account
CREATE POLICY "Users can only insert their own files"
    ON public.lifetrace_files
    FOR INSERT
    WITH CHECK (auth.uid() = user_id);

-- C. UPDATE: Users can only update their own descriptions and tags
CREATE POLICY "Users can only update their own files"
    ON public.lifetrace_files
    FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

-- D. DELETE: Users can only delete their own files
CREATE POLICY "Users can only delete their own files"
    ON public.lifetrace_files
    FOR DELETE
    USING (auth.uid() = user_id);
