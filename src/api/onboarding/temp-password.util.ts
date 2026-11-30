import { randomInt } from 'crypto';

/** Sin caracteres ambiguos (0/O, 1/l/I). */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';

/**
 * Contraseña temporal legible para dictar por teléfono/SMS: "kmrt-4829-bxqe"
 * (14 caracteres, ~50 bits). El usuario debe cambiarla al entrar.
 */
export const generateTempPassword = (): string => {
  const pick = (alphabet: string, n: number) => Array.from({ length: n }, () => alphabet[randomInt(alphabet.length)]).join('');
  return `${pick(LETTERS, 4)}-${pick(DIGITS, 4)}-${pick(LETTERS, 4)}`;
};
