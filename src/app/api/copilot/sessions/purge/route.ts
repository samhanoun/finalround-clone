import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { jsonError } from '@/lib/api';
import { rateLimit } from '@/lib/rateLimit';
import { getAuthUser } from '@/lib/supabase/authUser';

const DELETE_ALL_CONFIRMATION = 'DELETE ALL COPILOT DATA';

const PurgeBodySchema = z.object({
  confirmation: z.string().min(1),
  confirmUserId: z.string().min(1).optional(),
});

function getClientIp(req: NextRequest) {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

function getRequestId(req: NextRequest) {
  return req.headers.get('x-request-id') || crypto.randomUUID();
}

function logCopilotRouteError(route: string, requestId: string, errorClass: string, meta?: Record<string, unknown>) {
  console.error('[copilot]', { route, requestId, errorClass, ...(meta ?? {}) });
}

function internalError(requestId: string) {
  return jsonError(500, 'internal_error', { requestId });
}

export async function DELETE(req: NextRequest) {
  const requestId = getRequestId(req);
  const ip = getClientIp(req);
  const anonymousRl = await rateLimit({ key: `copilot:purge:anon:${ip}`, limit: 10, windowMs: 60_000 });
  if (!anonymousRl.ok) return jsonError(429, 'rate_limited');

  const parse = PurgeBodySchema.safeParse(await req.json().catch(() => null));
  if (!parse.success) return jsonError(400, 'invalid_body', parse.error.flatten());

  if (parse.data.confirmation !== DELETE_ALL_CONFIRMATION) {
    return jsonError(400, 'invalid_confirmation');
  }

  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);
  if (!authUser) return jsonError(401, 'unauthorized');

  const userId = authUser.id;
  const userRl = await rateLimit({ key: `copilot:purge:user:${userId}`, limit: 5, windowMs: 60_000 });
  if (!userRl.ok) return jsonError(429, 'rate_limited');

  if (parse.data.confirmUserId && parse.data.confirmUserId !== userId) {
    return jsonError(403, 'confirmation_user_mismatch');
  }

  const [
    { count: eventCount, error: eventCountError },
    { count: summaryCount, error: summaryCountError },
    { count: sessionCount, error: sessionCountError },
    { count: activeSessionCount, error: activeSessionCountError },
    { count: memoryCount, error: memoryCountError },
  ] = await Promise.all([
    supabase.from('copilot_events').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('copilot_summaries').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('copilot_sessions').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    supabase.from('copilot_sessions').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('status', 'active'),
    // Memories learned from live sessions go with them; ones the user added in Goals stay.
    supabase.from('memories').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('source', 'session'),
  ]);

  if (eventCountError || summaryCountError || sessionCountError || activeSessionCountError || memoryCountError) {
    logCopilotRouteError('/api/copilot/sessions/purge', requestId, 'db_count_records_failed', {
      eventsCode: eventCountError?.code ?? null,
      summariesCode: summaryCountError?.code ?? null,
      sessionsCode: sessionCountError?.code ?? null,
      activeSessionsCode: activeSessionCountError?.code ?? null,
      memoriesCode: memoryCountError?.code ?? null,
    });
    return internalError(requestId);
  }

  if ((activeSessionCount ?? 0) > 0) {
    return jsonError(409, 'session_active', { message: 'Stop active sessions before deleting all copilot data.' });
  }

  const { error: eventsDeleteError } = await supabase.from('copilot_events').delete().eq('user_id', userId);
  if (eventsDeleteError) {
    logCopilotRouteError('/api/copilot/sessions/purge', requestId, 'db_delete_events_failed', {
      code: eventsDeleteError.code ?? null,
    });
    return internalError(requestId);
  }

  const { error: summariesDeleteError } = await supabase.from('copilot_summaries').delete().eq('user_id', userId);
  if (summariesDeleteError) {
    logCopilotRouteError('/api/copilot/sessions/purge', requestId, 'db_delete_summaries_failed', {
      code: summariesDeleteError.code ?? null,
    });
    return internalError(requestId);
  }

  const { error: memoriesDeleteError } = await supabase.from('memories').delete().eq('user_id', userId).eq('source', 'session');
  if (memoriesDeleteError) {
    logCopilotRouteError('/api/copilot/sessions/purge', requestId, 'db_delete_memories_failed', {
      code: memoriesDeleteError.code ?? null,
    });
    return internalError(requestId);
  }

  const { error: sessionsDeleteError } = await supabase.from('copilot_sessions').delete().eq('user_id', userId);
  if (sessionsDeleteError) {
    logCopilotRouteError('/api/copilot/sessions/purge', requestId, 'db_delete_sessions_failed', {
      code: sessionsDeleteError.code ?? null,
    });
    return internalError(requestId);
  }

  return NextResponse.json({
    ok: true,
    requestId,
    deleted: {
      events: eventCount ?? 0,
      summaries: summaryCount ?? 0,
      sessions: sessionCount ?? 0,
      memories: memoryCount ?? 0,
    },
  });
}
