import { PANEL_BASE_URL } from '../config';
import { getToken } from '../entitlement';

/**
 * Inteligência Artificial paga em AGW (créditos de IA da Agathas, 1 AGW = R$ 1,00).
 *
 * Desde 26/11/2026 (decisão de 22/11) o app não guarda chave de provedor nenhuma: tudo que
 * ele pede à IA (macros de preparos/bebidas, calorias de cardio e musculação) passa por
 * `callAI`, que chama o painel (`/api/ia/gerar`) com o token do login. O painel repassa à
 * central de IA do YESHUA (Gemini pelo Vertex), que debita os AGW da conta.
 */

export class AiError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
  }
}

/** A IA depende só do login (o token do painel). */
export async function hasAIKey(): Promise<boolean> {
  return !!(await getToken());
}

const TIMEOUT_MS = 70_000;

async function chamarPainel(path: string, init: RequestInit = {}): Promise<any> {
  const token = await getToken();
  if (!token) throw new AiError('Entre na sua conta para usar a IA.', 'NO_KEY');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${PANEL_BASE_URL}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    throw new AiError('Sem conexão com o servidor. Verifique sua internet.', 'NETWORK');
  } finally {
    clearTimeout(timer);
  }

  let corpo: any = null;
  try {
    corpo = await res.json();
  } catch {
    corpo = null;
  }
  if (res.ok) return corpo;
  if (res.status === 401) throw new AiError('Sessão expirada. Entre de novo na sua conta.', 'AUTH');
  if (res.status === 402) {
    throw new AiError(corpo?.message ?? 'Seus AGW acabaram. Compre mais créditos para usar a IA.', 'NO_CREDITS');
  }
  if (res.status === 403) throw new AiError('Sua assinatura está inativa.', 'NOT_ENTITLED');
  if (res.status === 429) throw new AiError('Muitos pedidos seguidos. Espere um minuto e tente de novo.', 'RATE_LIMIT');
  throw new AiError(corpo?.message ?? 'IA indisponível no momento. Tente de novo em instantes.', 'HTTP');
}

/** Chama a IA e devolve o objeto JSON da resposta. */
export async function callAI(systemPrompt: string, userPrompt: string): Promise<any> {
  const prompt = userPrompt.trim();
  if (!prompt) throw new AiError('Descreva antes de pedir a estimativa.', 'EMPTY');

  const corpo = await chamarPainel('/api/ia/gerar', {
    method: 'POST',
    body: JSON.stringify({ sistema: systemPrompt, prompt, descricao: 'Estimativa do app' }),
  });
  const texto = typeof corpo?.texto === 'string' ? corpo.texto : '';
  try {
    // O modelo às vezes embrulha o JSON em ```json ... ```.
    return JSON.parse(texto.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    throw new AiError('A IA não devolveu uma resposta válida. Tente de novo.', 'PARSE');
  }
}

export type SaldoAgw = { saldo: number; ilimitada: boolean };

/** Saldo de AGW da conta (para o Perfil). */
export async function getSaldoAgw(): Promise<SaldoAgw> {
  const corpo = await chamarPainel('/api/ia/saldo');
  return { saldo: Number(corpo?.saldo ?? 0), ilimitada: !!corpo?.ilimitada };
}
