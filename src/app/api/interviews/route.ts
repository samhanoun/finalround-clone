import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { jsonError } from '@/lib/api';
import { rateLimit } from '@/lib/rateLimit';
import { getAuthUser } from '@/lib/supabase/authUser';

const CreateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  status: z.string().min(1).max(50).optional(),
  meta: z.record(z.string(), z.any()).optional(),
});

export async function GET(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rl = await rateLimit({ key: `interview_sessions:get:${ip}`, limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);
  if (!authUser) return jsonError(401, 'unauthorized');

  const { data, error } = await supabase
    .from('interview_sessions')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return jsonError(500, 'db_error', error);
  return NextResponse.json({ sessions: data });
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rl = await rateLimit({ key: `interview_sessions:post:${ip}`, limit: 30, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  const parse = CreateSchema.safeParse(await req.json().catch(() => null));
  if (!parse.success) return jsonError(400, 'invalid_body', parse.error.flatten());

  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);
  if (!authUser) return jsonError(401, 'unauthorized');

  const { data, error } = await supabase
    .from('interview_sessions')
    .insert({
      user_id: authUser.id,
      title: parse.data.title ?? 'Interview',
      status: parse.data.status ?? 'draft',
      meta: parse.data.meta ?? {},
    })
    .select('*')
    .single();

  if (error) return jsonError(500, 'db_error', error);
  return NextResponse.json({ session: data }, { status: 201 });
}
