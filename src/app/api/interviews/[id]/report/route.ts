import { after, NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { LLMUnavailableError } from '@/lib/llmRouter';
import { completeChat } from '@/lib/practice/practice';
import { userModels } from '@/lib/answerModels';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { jsonError } from '@/lib/api';
import { rateLimit } from '@/lib/rateLimit';
import { normalizePracticeReport } from '@/lib/mockInterviewReport';
import { notify } from '@/lib/notify';
import { getAuthUser } from '@/lib/supabase/authUser';

const GenerateReportSchema = z.object({
  mode: z.enum(['general', 'behavioral', 'technical', 'situational']).default('general'),
});

// System prompt for report generation
/** Marks the task for the e2e fake model. */
const TASK_REPORT = 'TASK: practice_report';

const REPORT_SYSTEM_PROMPT = `You are an expert interview coach. Analyze the candidate's responses to generate a comprehensive mock interview report.

Evaluate each response on four key dimensions:
1. CLARITY: How clearly did the candidate communicate? (1-5)
2. CONFIDENCE: How confident did the candidate sound? (1-5)
3. RELEVANCE: How relevant was the answer to the question? (1-5)
4. STRUCTURE: How well-organized was the response? (1-5)

For each dimension, provide:
- score: 1-5 integer
- evidence: Specific quote or observation supporting the score
- recommendation: Actionable improvement tip

Finally, generate:
- overall_score: 0-100 weighted average
- hiring_signal: one of [strong_no_hire, no_hire, lean_no_hire, lean_hire, hire, strong_hire]
- summary: 2-3 sentence overall assessment
- strengths: Array of 3-5 specific strengths
- weaknesses: Array of 3-5 specific areas for improvement
- next_steps: Array of 3-5 prioritized action items (P1, P2, P3...)

Output ONLY valid JSON matching this exact structure. No markdown, no explanation.`;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rl = await rateLimit({ key: `interview_report:post:${ip}`, limit: 15, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  const { id } = await ctx.params;
  const parse = GenerateReportSchema.safeParse(await req.json().catch(() => null));
  if (!parse.success) return jsonError(400, 'invalid_body', parse.error.flatten());

  const mode = parse.data.mode;

  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);
  if (!authUser) return jsonError(401, 'unauthorized');

  // The session (which must be the user's), its questions and the user's models are read at
  // once. Questions are only used once the session is known to be theirs (and RLS limits them too).
  const [{ data: session }, { data: questions }, models] = await Promise.all([
    supabase.from('interview_sessions').select('*').eq('id', id).eq('user_id', authUser.id).single(),
    supabase
      .from('interview_questions')
      .select('*')
      .eq('session_id', id)
      .order('order_index', { ascending: true })
      // A follow-up shares its question's order_index and comes after it.
      .order('created_at', { ascending: true }),
    userModels(supabase, authUser.id),
  ]);

  if (!session) return jsonError(404, 'not_found');

  if (!questions || questions.length === 0) {
    return jsonError(400, 'no_questions', { message: 'No questions to generate report from' });
  }

  // Build prompt with Q&A. A follow-up the candidate skipped isn't part of the interview.
  const qaList = questions
    .filter((q) => !(q.rubric?.follow_up_of && !q.response_text))
    .map((q, i) => {
      const difficulty = q.difficulty || 'medium';
      const type = q.question_type || 'general';
      const label = q.rubric?.follow_up_of ? `Q${i + 1} (follow-up to the question before)` : `Q${i + 1}`;
      return `${label} [${type}, ${difficulty}]: ${q.question_text}\nA: ${q.response_text || '(no response)'}`;
    })
    .join('\n\n');

  const userPrompt = `Interview Mode: ${mode}\n\nInterview Q&A:\n${qaList}\n\nGenerate the report in JSON format.`;

  const model = models.answer;

  const admin = createAdminClient();

  // Log job
  const { data: job } = await admin
    .from('jobs')
    .insert({
      user_id: authUser.id,
      kind: 'interview_report',
      status: 'running',
      provider: model.startsWith('claude-') ? 'anthropic' : 'openai',
      model,
      input: { mode, question_count: questions.length },
      started_at: new Date().toISOString(),
    })
    .select('*')
    .single();

  try {
    const content = await completeChat({
      model,
      system: [`${TASK_REPORT}\n${REPORT_SYSTEM_PROMPT}`],
      messages: [{ role: 'user', content: userPrompt }],
      temperature: 0.3,
      maxTokens: 2_000,
      timeoutMs: 60_000,
    });
    
    // Parse the JSON response
    let parsedReport: unknown;
    try {
      // Try to extract JSON from the response (in case there's extra text)
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsedReport = JSON.parse(jsonMatch[0]);
      } else {
        throw new Error('No JSON found in response');
      }
    } catch {
      console.error('[report] Failed to parse LLM response:', content.slice(0, 500));
      parsedReport = null;
    }

    // The practice rubric (four areas), keeping only what the model wrote. Never
    // save a stand-in: without a real score there is no report.
    const normalizedReport = normalizePracticeReport(parsedReport, mode);
    if (!normalizedReport) {
      throw new Error('The model reply had no usable report');
    }

    // Save report to database
    const { data: savedReport, error: saveErr } = await admin
      .from('interview_reports')
      .insert({
        session_id: id,
        user_id: authUser.id,
        mode: normalizedReport.mode,
        overall_score: normalizedReport.overall_score,
        hiring_signal: normalizedReport.hiring_signal,
        summary: normalizedReport.summary,
        strengths: normalizedReport.strengths,
        weaknesses: normalizedReport.weaknesses,
        next_steps: normalizedReport.next_steps,
        rubric: normalizedReport.rubric,
        generated_at: new Date().toISOString(),
      })
      .select('*')
      .single();

    if (saveErr) {
      console.error('[report] Failed to save report:', saveErr);
    } else {
      // The next step, where the user will see it later (bell, email, device).
      const nextStep = normalizedReport.next_steps[0]?.replace(/^P\d+:\s*/, '');
      const userId = authUser.id;
      after(() =>
        notify(userId, {
          type: 'ai_suggestion',
          title: `Practice report: ${normalizedReport.overall_score}/100`,
          message: nextStep ? `Next step: ${nextStep}` : normalizedReport.summary,
          url: `/interview/${id}`,
          data: { sessionId: id },
          i18n: nextStep
            ? { key: 'practiceReportStep', params: { score: normalizedReport.overall_score, step: nextStep } }
            : { key: 'practiceReport', params: { score: normalizedReport.overall_score } },
        }),
      );
    }

    await supabase
      .from('interview_sessions')
      .update({ status: 'completed' })
      .eq('id', id)
      .eq('user_id', authUser.id);

    // Update job status
    if (job?.id) {
      await admin
        .from('jobs')
        .update({
          status: 'succeeded',
          output: normalizedReport as unknown as Record<string, unknown>,
          finished_at: new Date().toISOString(),
        })
        .eq('id', job.id);
    }

    return NextResponse.json({ 
      report: normalizedReport,
      saved: !!savedReport,
      jobId: job?.id ?? null 
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'unknown_error';
    const unavailable = e instanceof LLMUnavailableError;

    if (job?.id) {
      await admin
        .from('jobs')
        .update({
          status: 'failed',
          error: msg,
          finished_at: new Date().toISOString(),
        })
        .eq('id', job.id);
    }

    if (unavailable) return jsonError(503, 'llm_unavailable');
    return jsonError(500, 'report_generation_failed', { message: msg });
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rl = await rateLimit({ key: `interview_report:get:${ip}`, limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });

  const { id } = await ctx.params;
  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);
  if (!authUser) return jsonError(401, 'unauthorized');

  // The session check and the latest report are read at once; the report only goes out
  // when the session is the user's (RLS limits reports to them too).
  const [{ data: session }, { data: report, error }] = await Promise.all([
    supabase.from('interview_sessions').select('id').eq('id', id).eq('user_id', authUser.id).single(),
    supabase.from('interview_reports').select('*').eq('session_id', id).order('generated_at', { ascending: false }).limit(1).single(),
  ]);

  if (!session) return jsonError(404, 'not_found');

  if (error || !report) return jsonError(404, 'report_not_found');

  return NextResponse.json({ report });
}
