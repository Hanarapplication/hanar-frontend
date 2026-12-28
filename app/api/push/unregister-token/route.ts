import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { createClient, type User } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
}

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

/**
 * POST /api/push/unregister-token
 *
 * Removes ONLY the current device's FCM token for the authenticated user on sign-out,
 * leaving all other logged-in devices intact.
 *
 * Auth: prefer Bearer when present (native), else cookie session (browser).
 * Body: `{ "token": string }`
 */
export async function POST(req: Request) {
  try {
    let authedUser: User | null = null;

    const authHeader = req.headers.get('authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (bearer) {
      const { data, error } = await supabaseAdmin.auth.getUser(bearer);
      if (!error && data.user) authedUser = data.user;
    }

    if (!authedUser) {
      const supabaseServer = createRouteHandlerClient({ cookies });
      const {
        data: { user },
      } = await supabaseServer.auth.getUser();
      authedUser = user ?? null;
    }

    if (!authedUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: { token?: string };
    try {
      body = (await req.json()) as { token?: string };
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const rawToken = (body.token || '').trim();
    if (!rawToken) {
      return NextResponse.json({ error: 'Missing token' }, { status: 400 });
    }

    const [appDel, webDel] = await Promise.all([
      supabaseAdmin
        .from('user_push_tokens')
        .delete()
        .eq('user_id', authedUser.id)
        .eq('token', rawToken),
      supabaseAdmin
        .from('push_tokens')
        .delete()
        .eq('user_id', authedUser.id)
        .eq('token', rawToken),
    ]);

    if (appDel.error) {
      console.error('[push/unregister-token] user_push_tokens delete failed', {
        userId: authedUser.id,
        message: appDel.error.message,
        code: appDel.error.code,
      });
    }
    if (webDel.error) {
      console.error('[push/unregister-token] push_tokens delete failed', {
        userId: authedUser.id,
        message: webDel.error.message,
        code: webDel.error.code,
      });
    }

    console.log('[push/unregister-token] removed device token', {
      userId: authedUser.id,
      tokenLength: rawToken.length,
    });

    return NextResponse.json({ success: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unexpected error';
    console.error('[push/unregister-token] error', { message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
