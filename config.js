// Public, per-deployment settings. scripts/phase0-wizard.sh writes the real values.
// Only public identifiers belong here: the Supabase publishable key and the Google web client ID are safe to ship.
export const config = {
  supabaseUrl: '',
  supabaseKey: '',
  googleClientId: ''
};
export const configured = () => Boolean(config.supabaseUrl && config.supabaseKey);
