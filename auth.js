// Supabase session handling (IMPLEMENTATION.md §6.1). supabase-js loads only when an account feature needs it.
import { config, configured } from './config.js';

let client;

function loadLibrary() {
  if (globalThis.supabase?.createClient) return Promise.resolve(globalThis.supabase);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/supabase-2.121.0.js';
    script.addEventListener('load', () => globalThis.supabase?.createClient ? resolve(globalThis.supabase) : reject(new Error('authUnavailable')), { once: true });
    script.addEventListener('error', () => { script.remove(); reject(new Error('authUnavailable')); }, { once: true });
    document.head.append(script);
  });
}

export async function authClient() {
  if (!configured()) throw new Error('authNotConfigured');
  if (!client) {
    client = loadLibrary().then(library => library.createClient(config.supabaseUrl, config.supabaseKey, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })).catch(error => { client = undefined; throw error; });
  }
  return client;
}

export async function currentUser() {
  const supabase = await authClient();
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session?.user ?? null;
}

// Returns to the same route after Google and Supabase finish (IMPLEMENTATION.md §5.1). Google always shows its
// account chooser, so a traveler who signed out can sign in with a different Google account.
export async function signIn(returnPath = location.pathname + location.search) {
  const supabase = await authClient();
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'google',
    options: { redirectTo: location.origin + returnPath, queryParams: { prompt: 'select_account' } } });
  if (error) throw error;
}

// Signs out on this device only, and never depends on the network: the saved session is removed even offline.
export async function signOut() {
  const supabase = await authClient();
  const { error } = await supabase.auth.signOut({ scope: 'local' });
  if (error) throw error;
}
