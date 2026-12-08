import 'dotenv/config';

function required(name) {
  const v = process.env[name]?.trim();
  return v ? v : null;
}

export const config = {
  port: Number(process.env.PORT ?? 3001),
  agora: {
    appId: required('AGORA_APP_ID'),
    appCertificate: required('AGORA_APP_CERTIFICATE'),
    customerId: required('AGORA_CUSTOMER_ID'),
    customerSecret: required('AGORA_CUSTOMER_SECRET'),
    sttBotUid: process.env.AGORA_STT_BOT_UID?.trim() || '900001',
    sttLanguage: process.env.AGORA_STT_LANGUAGE?.trim() || 'en-US',
    sttMaxIdleSeconds: Number(process.env.AGORA_STT_MAX_IDLE ?? 60),
    apiBase: process.env.AGORA_API_BASE?.trim() || 'https://api.agora.io',
    tokenTtlSeconds: Number(process.env.AGORA_TOKEN_TTL ?? 3600),
  },
  summary: {
    provider: (process.env.SUMMARY_PROVIDER?.trim().toLowerCase() === 'extractive') ? 'extractive' : 'gemini',
  },
  gemini: {
    apiKey: required('GEMINI_API_KEY'),
    model: process.env.GEMINI_MODEL?.trim() || 'gemini-3.8-flash',
    fallbackModels: (process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-flash-latest,gemini-flash-lite-latest')
      .split(',').map((m) => m.trim()).filter(Boolean),
  },
};

export function missingConfig() {
  const m = [];
  if (!config.agora.appId) m.push('AGORA_APP_ID');
  if (!config.agora.appCertificate) m.push('AGORA_APP_CERTIFICATE');
  if (!config.agora.customerId) m.push('AGORA_CUSTOMER_ID');
  if (!config.agora.customerSecret) m.push('AGORA_CUSTOMER_SECRET');
  if (!config.gemini.apiKey && config.summary.provider === 'gemini') m.push('GEMINI_API_KEY (notes will use the offline summarizer)');
  return m;
}
