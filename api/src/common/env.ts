/** Falha no arranque se faltar um segredo ou se ainda tiver o valor do exemplo. */
export function requireSecret(name: string): string {
  const value = process.env[name];
  if (!value || value.length < 32) {
    throw new Error(`${name} tem de ter pelo menos 32 caracteres (ver .env.example).`);
  }
  return value;
}

export const appUrl = () => process.env.APP_URL ?? 'http://localhost';
