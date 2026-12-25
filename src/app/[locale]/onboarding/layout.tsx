import { getLocale } from 'next-intl/server';
import { redirect } from '@/i18n/routing';
import { createClient } from '@/lib/supabase/server';
import { getAuthUser } from '@/lib/supabase/authUser';

export default async function OnboardingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const locale = await getLocale();
  const supabase = await createClient();
  const user = await getAuthUser(supabase);

  if (!user) {
    return redirect({ href: '/auth?next=/onboarding', locale });
  }

  // Check if onboarding is already completed
  const { data: profile } = await supabase
    .from('profiles')
    .select('onboarding_completed')
    .eq('id', user.id)
    .single();

  if (profile?.onboarding_completed) {
    return redirect({ href: '/dashboard', locale });
  }

  // OnboardingFlow lays out its own full-height page.
  return children;
}
