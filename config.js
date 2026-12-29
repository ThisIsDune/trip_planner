// Public, per-deployment settings written by scripts/phase0-wizard.sh.
// Only public identifiers belong here: the Supabase publishable key and the Google web client ID are safe to ship.
export const config = {
  supabaseUrl: 'https://udeqflirorytpdqbmham.supabase.co',
  supabaseKey: 'sb_publishable_QUkALjIbv3YL2vtApRYtbQ_WelZc3jZ',
  googleClientId: '62950931931-47b6q7ddje776c7dg25lh1gmnsiqcoqu.apps.googleusercontent.com'
};
export const configured = () => Boolean(config.supabaseUrl && config.supabaseKey);
