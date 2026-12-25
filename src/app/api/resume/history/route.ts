import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { jsonError } from '@/lib/api';
import { rateLimit } from '@/lib/rateLimit';
import { getAuthUser } from '@/lib/supabase/authUser';

export async function GET(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rl = await rateLimit({ key: `resume_history:get:${ip}`, limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);
  if (!authUser) return jsonError(401, 'unauthorized');

  const { data, error } = await supabase
    .from('resume_generations')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) return jsonError(500, 'db_error', error);
  return NextResponse.json({ generations: data });
}
