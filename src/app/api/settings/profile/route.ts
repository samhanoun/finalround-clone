import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { z } from 'zod';
import { LOCALES, DEFAULT_LOCALE, type Locale } from '@/i18n/locales';
import { getAuthUser } from '@/lib/supabase/authUser';

/**
 * The language the user is using right now: next-intl's NEXT_LOCALE cookie,
 * which follows the URL's locale. A new settings row starts with it, so emails
 * and push notifications aren't English just because the column defaults to it.
 */
function currentLocale(request: Request): Locale {
  const cookie = request.headers.get('cookie') ?? '';
  const value = /(?:^|;\s*)NEXT_LOCALE=([^;]+)/.exec(cookie)?.[1];
  return (LOCALES as readonly string[]).includes(value ?? '') ? (value as Locale) : DEFAULT_LOCALE;
}

const profileSchema = z.object({
  // null clears the field.
  full_name: z.string().max(100).nullable().optional(),
  avatar_url: z.string().url().nullable().optional(),
  target_roles: z.array(z.string().max(120)).max(10).optional(),
  // The app language (Settings → App language); emails and notifications use it too.
  language: z.enum(LOCALES).optional(),
  timezone: z.string().optional(),
  email_notifications: z.boolean().optional(),
});

export async function GET(request: Request) {
  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);

  if (!authUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // The profile and the settings row are independent: read both at once.
  const [{ data: profile, error: profileError }, { data: settings, error: settingsError }] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, email, full_name, avatar_url, target_roles, created_at')
      .eq('id', authUser.id)
      .single(),
    supabase
      .from('user_settings')
      .select('language, timezone, email_notifications, marketing_emails, two_factor_enabled')
      .eq('user_id', authUser.id)
      .maybeSingle(),
  ]);

  if (profileError) {
    return NextResponse.json({ error: 'Failed to fetch profile' }, { status: 500 });
  }

  // No settings row yet: create it (user_id is unique, so there is never more than one).
  if (!settingsError && !settings) {
    const { data: newSettings } = await supabase
      .from('user_settings')
      .insert({ user_id: authUser.id, language: currentLocale(request) })
      .select()
      .single();

    return NextResponse.json({
      profile: {
        ...profile,
        language: newSettings?.language ?? 'en',
        timezone: newSettings?.timezone ?? 'UTC',
        email_notifications: newSettings?.email_notifications ?? true,
        marketing_emails: newSettings?.marketing_emails ?? false,
        two_factor_enabled: newSettings?.two_factor_enabled ?? false,
      },
    });
  }

  if (settingsError) {
    return NextResponse.json({ error: 'Failed to fetch settings' }, { status: 500 });
  }

  return NextResponse.json({
    profile: {
      ...profile,
      ...settings,
    },
  });
}

export async function PATCH(request: Request) {
  const supabase = await createClient();
  const authUser = await getAuthUser(supabase);

  if (!authUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const validation = profileSchema.safeParse(body);

  if (!validation.success) {
    return NextResponse.json(
      { error: 'Invalid input', details: validation.error.issues },
      { status: 400 }
    );
  }

  const { full_name, avatar_url, target_roles, language, timezone, email_notifications } = validation.data;

  // Update profile
  const profileUpdate: Record<string, unknown> = {};
  if (full_name !== undefined) profileUpdate.full_name = full_name;
  if (avatar_url !== undefined) profileUpdate.avatar_url = avatar_url;
  if (target_roles !== undefined) profileUpdate.target_roles = target_roles;

  if (Object.keys(profileUpdate).length > 0) {
    const { error: profileError } = await supabase
      .from('profiles')
      .update(profileUpdate)
      .eq('id', authUser.id);

    if (profileError) {
      return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
    }
  }

  // Update or insert user settings
  const settingsUpdate: Record<string, unknown> = {};
  if (language !== undefined) settingsUpdate.language = language;
  if (timezone !== undefined) settingsUpdate.timezone = timezone;
  if (email_notifications !== undefined) settingsUpdate.email_notifications = email_notifications;

  if (Object.keys(settingsUpdate).length > 0) {
    // Try to update first
    const { data: existing } = await supabase
      .from('user_settings')
      .select('id')
      .eq('user_id', authUser.id)
      .single();

    if (existing) {
      const { error: settingsError } = await supabase
        .from('user_settings')
        .update(settingsUpdate)
        .eq('user_id', authUser.id);

      if (settingsError) {
        return NextResponse.json({ error: 'Failed to update settings' }, { status: 500 });
      }
    } else {
      const { error: settingsError } = await supabase
        .from('user_settings')
        .insert({ user_id: authUser.id, ...settingsUpdate });

      if (settingsError) {
        return NextResponse.json({ error: 'Failed to create settings' }, { status: 500 });
      }
    }
  }

  return NextResponse.json({ success: true });
}
