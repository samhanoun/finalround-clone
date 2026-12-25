import { createBrowserClient } from '@supabase/ssr';

/**
 * Browser Supabase client. It reads the two public values straight from
 * process.env (Next.js inlines NEXT_PUBLIC_* at build time) instead of through
 * '@/lib/env': that module validates every server variable with zod, and
 * importing it here put zod in the JavaScript of nearly every page.
 */
export function createClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url) throw new Error('Missing env var: NEXT_PUBLIC_SUPABASE_URL');
  if (!anonKey) throw new Error('Missing env var: NEXT_PUBLIC_SUPABASE_ANON_KEY');
  return createBrowserClient(url, anonKey);
}
