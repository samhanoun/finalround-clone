import { getLocale, getTranslations } from 'next-intl/server';
import { redirect } from '@/i18n/routing';
import { AppShell } from '@/components/AppShell';
import { getServerOrganizationClient, getUserOrganizationContext } from '@/lib/organizations';
import TeamsClient from './TeamsClient';
import { getAuthUser } from '@/lib/supabase/authUser';

export default async function TeamsPage() {
  const tPage = await getTranslations('PageTitles');
  const supabase = await getServerOrganizationClient();
  const user = await getAuthUser(supabase);

  if (!user) {
    // Back to Teams after signing in, in the same language.
    return redirect({ href: '/auth?next=/teams', locale: await getLocale() });
  }

  const { organization, role } = await getUserOrganizationContext(supabase);

  return (
    <AppShell title={tPage('teams')}>
      <TeamsClient initialOrganization={organization} role={role} userId={user.id} />
    </AppShell>
  );
}
