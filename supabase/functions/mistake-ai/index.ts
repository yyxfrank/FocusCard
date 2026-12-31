import { createMistakeAIHandler } from './handler.mjs';

function projectKey(keys: string, legacy: string): string {
  const key = JSON.parse(Deno.env.get(keys) || '{}').default || Deno.env.get(legacy);
  if (!key) throw new Error(`Missing ${keys} configuration`);
  return key;
}

Deno.serve(createMistakeAIHandler({
  url: Deno.env.get('SUPABASE_URL')!,
  publicKey: projectKey('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'),
  secretKey: projectKey('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'),
}));
