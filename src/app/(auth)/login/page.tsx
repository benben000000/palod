'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Lock, UserPlus } from 'lucide-react';
import { PalodLogo } from '@/components/brand/palod-logo';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PalodPageLoader } from '@/components/ui/page-loader';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { sanitizeRedirectPath } from '@/lib/security/redirect';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const initialMode = params.get('mode') === 'signup' ? 'signup' : 'signin';
  const nextPath = sanitizeRedirectPath(params.get('next'), '/');

  const [authTab, setAuthTab] = useState<'signin' | 'signup'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isLocalSandbox =
    typeof window !== 'undefined' &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL.includes('your-project-ref.supabase.co') ||
      !(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY));

  async function resolvePostAuthRoute(): Promise<string> {
    try {
      const profileRes = await fetch('/api/profile', { cache: 'no-store' });
      if (profileRes.ok) {
        const profileData = (await profileRes.json()) as { profile?: unknown };
        return profileData.profile ? nextPath : '/onboarding';
      }
    } catch {
      // Fallback to onboarding if profile lookup fails
    }
    return '/onboarding';
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      if (isLocalSandbox) {
        const res = await fetch('/api/auth/sandbox-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'signin', email, password }),
        });
        const data = (await res.json()) as { has_profile?: boolean; error?: { message?: string } };
        if (!res.ok) throw new Error(data.error?.message || 'Sign in failed');
        router.push(data.has_profile ? nextPath : '/onboarding');
        router.refresh();
        return;
      }

      const supabase = createSupabaseBrowserClient();
      const { error: authErr } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (authErr) throw authErr;
      const dest = await resolvePostAuthRoute();
      router.push(dest);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  async function handleMagicLink() {
    if (!email.trim()) {
      setError('Enter your email address first.');
      return;
    }
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: authErr } = await supabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
      });
      if (authErr) throw authErr;
      setMessage('Magic login link sent! Check your email inbox.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send magic link.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSignUp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      if (isLocalSandbox) {
        const res = await fetch('/api/auth/sandbox-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'signup',
            email,
            password,
            full_name: fullName.trim() || undefined,
          }),
        });
        const data = (await res.json()) as { has_profile?: boolean; error?: { message?: string } };
        if (!res.ok) throw new Error(data.error?.message || 'Account creation failed');
        router.push(data.has_profile ? nextPath : '/onboarding');
        router.refresh();
        return;
      }

      const signupRes = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email,
          password,
          full_name: fullName.trim() || undefined,
        }),
      });
      const signupJson = (await signupRes.json()) as { ok?: boolean; error?: { message?: string } };
      if (!signupRes.ok) {
        throw new Error(signupJson.error?.message || 'Account creation failed');
      }

      const supabase = createSupabaseBrowserClient();
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInErr) throw signInErr;

      const dest = await resolvePostAuthRoute();
      router.push(dest);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
      setLoading(false);
    }
  }

  async function handleDemoEnter() {
    if (!isLocalSandbox) {
      router.push('/demo/try');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/sandbox-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'demo', email: 'demo-msme@tingi.test' }),
      });
      const data = (await res.json()) as { has_profile?: boolean; error?: { message?: string } };
      if (!res.ok) throw new Error(data.error?.message || 'Unable to start demo session.');
      router.push(data.has_profile ? nextPath : '/onboarding');
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-8">
      <Card className="cattleya-sheet">
        <CardHeader className="border-b border-[#D5DFEC] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <Link href="/">
              <PalodLogo />
            </Link>
            <span className="text-xs font-medium text-[#52627A]">Demo</span>
          </div>
          <CardTitle className="text-xl">{authTab === 'signup' ? 'Create Account' : 'Sign In'}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 pt-4">
          <Tabs
            value={authTab}
            onValueChange={(v) => {
              setError(null);
              setMessage(null);
              setAuthTab(v as 'signin' | 'signup');
            }}
          >
            <TabsList>
              <TabsTrigger value="signin" data-testid="auth-tab-signin">
                Sign In
              </TabsTrigger>
              <TabsTrigger value="signup" data-testid="auth-tab-signup">
                Create Account
              </TabsTrigger>
            </TabsList>

            <TabsContent value="signin" className="pt-4">
              <form onSubmit={handleSignIn} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="signin-email">Email</Label>
                  <Input
                    id="signin-email"
                    type="email"
                    placeholder="owner@myshop.ph"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    data-testid="signin-email-input"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signin-password">Password</Label>
                  <Input
                    id="signin-password"
                    type="password"
                    placeholder="••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    data-testid="signin-password-input"
                  />
                </div>
                <Button type="submit" className="w-full" disabled={loading} data-testid="signin-submit-btn">
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
                  Sign In
                </Button>
                {!isLocalSandbox && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="w-full text-xs text-[#52627A]"
                    onClick={handleMagicLink}
                    disabled={loading}
                    data-testid="signin-magic-link-btn"
                  >
                    Send magic login link instead
                  </Button>
                )}
              </form>
            </TabsContent>

            <TabsContent value="signup" className="pt-4">
              <form onSubmit={handleSignUp} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="signup-name">Name (Optional)</Label>
                  <Input
                    id="signup-name"
                    placeholder="Bea Reyes"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    data-testid="signup-name-input"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-email">Email</Label>
                  <Input
                    id="signup-email"
                    type="email"
                    placeholder="owner@myshop.ph"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    data-testid="signup-email-input"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-password">Password (min 6 chars)</Label>
                  <Input
                    id="signup-password"
                    type="password"
                    minLength={6}
                    placeholder="••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    data-testid="signup-password-input"
                  />
                </div>
                <Button type="submit" className="w-full" disabled={loading} data-testid="signup-submit-btn">
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                  Create Account
                </Button>
              </form>
            </TabsContent>
          </Tabs>

          <div className="border-t border-dashed border-[#C5D2E3] pt-3">
            <Button
              variant="stamp"
              className="w-full"
              onClick={handleDemoEnter}
              disabled={loading}
              data-testid="demo-login-btn"
            >
              Try Instant Demo
            </Button>
          </div>

          {message && (
            <Alert variant="success">
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<PalodPageLoader label="Opening sign-in desk..." />}>
      <LoginInner />
    </Suspense>
  );
}
