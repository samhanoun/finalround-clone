import type { SupabaseClient } from '@supabase/supabase-js';

/** The signed-in user as the access token states it: enough to scope queries and send email. */
export type AuthUser = { id: string; email: string | null };

type ClaimsClient = { auth: Pick<SupabaseClient['auth'], 'getClaims'> };

/**
 * The signed-in user from the session's access token, or null.
 *
 * getClaims verifies the token's signature and expiry locally (against
 * Supabase's cached public keys) when the project signs tokens with
 * asymmetric keys, so it skips the round trip to Supabase Auth that getUser
 * makes on every call. On projects still using the legacy shared JWT secret
 * it asks Supabase Auth, exactly like getUser. It refreshes a token that is
 * about to expire.
 *
 * The trade-off: a verified token stays valid until it expires (an hour by
 * default) even if the user signs out elsewhere or is banned. Code that must
 * see that at once, or needs the full account record (metadata, confirmed
 * email, identities), calls supabase.auth.getUser() instead.
 */
export async function getAuthUser(supabase: ClaimsClient): Promise<AuthUser | null> {
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims || typeof claims.sub !== 'string' || !claims.sub) return null;
  return { id: claims.sub, email: typeof claims.email === 'string' && claims.email ? claims.email : null };
}
