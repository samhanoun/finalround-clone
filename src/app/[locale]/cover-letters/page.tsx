import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/routing';
import { AppShell } from '@/components/AppShell';
import { RequireAuth } from '@/components/RequireAuth';
import { createClient } from '@/lib/supabase/server';
import { CoverLetters, type CoverLetter, type ResumeOption } from '@/components/coverLetters/CoverLetters';
import { getAuthUser } from '@/lib/supabase/authUser';

export default async function CoverLettersPage() {
  const tPage = await getTranslations('PageTitles');
  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);

  const [{ data: letters }, { data: resumes }] = authUser
    ? await Promise.all([
        supabase
          .from('cover_letters')
          .select('id, title, content, tone, status, metadata, created_at, updated_at')
          .eq('user_id', authUser.id)
          .order('updated_at', { ascending: false })
          .limit(50),
        supabase
          .from('resume_documents')
          .select('id, filename')
          .not('parsed_text', 'is', null)
          .order('created_at', { ascending: false })
          .limit(20),
      ])
    : [{ data: [] }, { data: [] }];

  return (
    <AppShell
      title={tPage('coverLetters')}
      actions={
        <Link className="button" href="/resume">
          {tPage('resumeLink')}
        </Link>
      }
    >
      <RequireAuth>
        <CoverLetters initialLetters={(letters ?? []) as CoverLetter[]} resumes={(resumes ?? []) as ResumeOption[]} />
      </RequireAuth>
    </AppShell>
  );
}
