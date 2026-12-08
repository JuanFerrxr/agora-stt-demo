import agoraToken from 'agora-token';
import { config } from './config.js';

const { RtcTokenBuilder, RtcRole } = agoraToken;

export function buildRtcToken(channelName, uid, ttl = config.agora.tokenTtlSeconds) {
  if (!config.agora.appId || !config.agora.appCertificate) {
    throw Object.assign(new Error('Server is missing AGORA_APP_ID or AGORA_APP_CERTIFICATE'), { status: 503 });
  }
  return RtcTokenBuilder.buildTokenWithUid(
    config.agora.appId,
    config.agora.appCertificate,
    channelName,
    Number(uid),
    RtcRole.PUBLISHER,
    ttl,
    ttl,
  );
}

export function validChannel(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(name);
}
