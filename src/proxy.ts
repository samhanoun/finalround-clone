import createMiddleware from 'next-intl/middleware';
import { routing } from '@/i18n/routing';
import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { requireEnv } from '@/lib/env';

// Handle internationalization
const intlMiddleware = createMiddleware(routing);

// Next 16 "proxy" (formerly middleware). It must live in src/ because the app
// router is in src/app; at the repo root it was never loaded.
export async function proxy(request: NextRequest) {
  // Run intl middleware first for locale routing
  const intlResponse = intlMiddleware(request);
  
  if (intlResponse) {
    // Initialize Supabase client
    const supabase = createServerClient(
      requireEnv('NEXT_PUBLIC_SUPABASE_URL'),
      requireEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY'),
      {
        cookies: {
          getAll() {
            return request.cookies.getAll();
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) => {
              request.cookies.set(name, value);
              intlResponse.cookies.set(name, value, options);
            });
          },
        },
      },
    );

    // Refresh the session when its token is close to expiring. getClaims verifies
    // the token locally (cached JWKS) on projects with asymmetric signing keys,
    // so most page loads skip the round trip to Supabase Auth that getUser made.
    // Pages and API routes still check the user themselves.
    await supabase.auth.getClaims();

    // API routes never pass through here (see the matcher), and they must not
    // get shared-cache headers: their responses are per user.
    return intlResponse;
  }

  return NextResponse.next({ request: { headers: request.headers } });
}

export const config = {
  // Match all pathnames except for
  // - api routes
  // - _next/static (static files)
  // - _next/image (image optimization files)
  // - favicon.ico
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)']
};
