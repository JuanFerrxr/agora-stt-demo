import { useCallback, useEffect, useRef, useState } from 'react';
import AgoraRTC from 'agora-rtc-sdk-ng';
import { api, stopSttOnUnload } from './api.js';
import { decodeStt } from './sttProto.js';

AgoraRTC.setLogLevel(3);

export const DEVICE_ERRORS = {
  PERMISSION_DENIED: 'permission was denied',
  NOT_READABLE: 'is being used by another app',
  DEVICE_NOT_FOUND: 'was not found',
};

const fmtTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function useCall() {
  const clientRef = useRef(null);
  const tracksRef = useRef({ mic: null, cam: null });
  const sessionRef = useRef(null);
  const startedSttRef = useRef(false);

  const [phase, setPhase] = useState('idle');
  const [connection, setConnection] = useState('DISCONNECTED');
  const [remoteUsers, setRemoteUsers] = useState([]);
  const [names, setNames] = useState({});
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [hasMic, setHasMic] = useState(false);
  const [hasCam, setHasCam] = useState(false);
  const [notices, setNotices] = useState([]);
  const [stt, setStt] = useState({ status: 'NOT_STARTED', busy: false });
  const [segments, setSegments] = useState([]);
  const [interim, setInterim] = useState({});
  const [speaking, setSpeaking] = useState({});
  const [joinedAt, setJoinedAt] = useState(null);
  const [networkQuality, setNetworkQuality] = useState(0);
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const namesRef = useRef({});

  const notify = useCallback((tone, text) => {
    const id = Math.random().toString(36).slice(2);
    setNotices((n) => [...n.filter((x) => x.text !== text), { id, tone, text }].slice(-4));
    if (tone !== 'error') setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), 6000);
  }, []);
  const dismiss = useCallback((id) => setNotices((n) => n.filter((x) => x.id !== id)), []);

  const refreshNames = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    try {
      const map = await api.participants(s.channel);
      namesRef.current = map;
      setNames(map);
      return map;
    } catch { return namesRef.current; }
  }, []);

  const speakerName = useCallback((uid) => {
    const s = sessionRef.current;
    if (s && String(uid) === String(s.uid)) return `${s.name} (you)`;
    return names[String(uid)] || `Guest ${uid}`;
  }, [names]);

  const onStreamMessage = useCallback((uid, payload) => {
    const s = sessionRef.current;
    if (!s || String(uid) !== String(s.botUid)) return;
    let msg;
    try { msg = decodeStt(payload); } catch (e) { console.warn('Could not decode STT message', e); return; }
    if (!msg) return;
    setStt((x) => (x.status === 'RUNNING' ? x : { ...x, status: 'RUNNING' }));
    if (msg.isFinal) {
      setInterim((m) => { const n = { ...m }; delete n[msg.speakerUid]; return n; });
      setSegments((list) => [...list, { speakerUid: msg.speakerUid, text: msg.text, ts: msg.time, time: fmtTime(msg.time) }]);
    } else {
      setInterim((m) => ({ ...m, [msg.speakerUid]: msg.text }));
    }
  }, []);

  const join = useCallback(async ({ name, channel, micOn: wantMic = true, camOn: wantCam = true, previewCam = null, previewMic = null, cameraId = null }) => {
    setPhase('joining');
    setSegments([]); setInterim({}); setNotices([]);
    const uid = Math.floor(Math.random() * 800000) + 1000;
    let health;
    try {
      health = await api.health();
      if (health.missing?.length) notify('warning', `Server .env is missing: ${health.missing.join(', ')}`);
      const { appId, token } = await api.token(channel, uid, name);
      if (!appId) throw new Error('The server has no AGORA_APP_ID configured');
      sessionRef.current = { channel, uid, name, botUid: String(health.sttBotUid), appId, cameraId };

      const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
      clientRef.current = client;

      client.on('connection-state-change', (cur, _prev, reason) => {
        setConnection(cur);
        if (cur === 'RECONNECTING') notify('warning', 'Connection lost. Reconnecting…');
        if (cur === 'DISCONNECTED' && reason && reason !== 'LEAVE') notify('error', `Disconnected (${reason}).`);
      });
      client.on('user-joined', async (user) => {
        syncRemote();
        if (String(user.uid) === sessionRef.current?.botUid) return;
        const map = await refreshNames();
        notify('info', `${map?.[String(user.uid)] || `Guest ${user.uid}`} joined the call.`);
      });
      client.on('user-published', async (user, mediaType) => {
        if (String(user.uid) === sessionRef.current?.botUid) return;
        await client.subscribe(user, mediaType);
        if (mediaType === 'audio') user.audioTrack?.play();
        syncRemote();
      });
      client.on('user-unpublished', syncRemote);
      client.on('user-left', (user, reason) => {
        syncRemote();
        if (String(user.uid) === sessionRef.current?.botUid) return;
        const who = namesRef.current[String(user.uid)] || `Guest ${user.uid}`;
        notify('info', reason === 'ServerTimeOut' ? `${who} lost their connection.` : `${who} left the call.`);
      });
      client.on('network-quality', (q) => setNetworkQuality(Math.max(q.uplinkNetworkQuality, q.downlinkNetworkQuality)));
      client.on('stream-message', onStreamMessage);
      client.on('token-privilege-will-expire', async () => {
        try {
          const t = await api.token(channel, uid, name);
          await client.renewToken(t.token);
        } catch (e) { notify('error', `Could not renew the token: ${e.message}`); }
      });
      client.on('token-privilege-did-expire', () => notify('error', 'Your session token expired. Leave and join again.'));

      function syncRemote() {
        const bot = sessionRef.current?.botUid;
        setRemoteUsers(client.remoteUsers.filter((u) => String(u.uid) !== bot).map((u) => ({ uid: u.uid, user: u, hasVideo: !!u.videoTrack, hasAudio: !!u.audioTrack })));
      }

      await Promise.race([
        client.join(appId, channel, token, uid),
        new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'NETWORK_TIMEOUT' })), 20000)),
      ]);
      await refreshNames();

      const toPublish = [];
      try {
        const mic = previewMic ?? await AgoraRTC.createMicrophoneAudioTrack();
        tracksRef.current.mic = mic;
        if (wantMic) toPublish.push(mic); else await mic.setEnabled(false);
        setHasMic(true); setMicOn(wantMic);
      } catch (e) {
        previewMic?.close();
        setHasMic(false);
        notify('error', `Microphone ${DEVICE_ERRORS[e.code] ?? 'is unavailable'}. Others will not hear you and you will not be transcribed.`);
      }
      if (wantCam) {
        try {
          tracksRef.current.cam = previewCam ?? await AgoraRTC.createCameraVideoTrack(cameraId ? { cameraId } : undefined);
          toPublish.push(tracksRef.current.cam);
          setHasCam(true); setCamOn(true);
        } catch (e) {
          setHasCam(false); setCamOn(false);
          notify('warning', `Camera ${DEVICE_ERRORS[e.code] ?? 'is unavailable'}. You joined with audio only.`);
        }
      } else {
        previewCam?.close();
        setHasCam(true); setCamOn(false);
      }
      if (toPublish.length) await client.publish(toPublish);
      syncRemote();
      setJoinedAt(Date.now());
      setPhase('joined');

      api.sttStatus(channel).then((r) => setStt((x) => ({ ...x, status: r.status }))).catch(() => {});
    } catch (e) {
      notify('error', joinErrorMessage(e));
      if (previewCam && tracksRef.current.cam !== previewCam) previewCam.close();
      if (previewMic && tracksRef.current.mic !== previewMic) previewMic.close();
      await cleanup();
      setPhase('idle');
    }
  }, [notify, onStreamMessage, refreshNames]); // eslint-disable-line react-hooks/exhaustive-deps

  async function cleanup() {
    const { mic, cam } = tracksRef.current;
    mic?.close(); cam?.close();
    tracksRef.current = { mic: null, cam: null };
    try { await clientRef.current?.leave(); } catch { /* ignore */ }
    clientRef.current?.removeAllListeners();
    clientRef.current = null;
    setRemoteUsers([]); setConnection('DISCONNECTED'); setHasMic(false); setHasCam(false);
    setSpeaking({}); setNetworkQuality(0); setAudioBlocked(false);
  }

  const leave = useCallback(async () => {
    const s = sessionRef.current;
    if (s && startedSttRef.current) {
      try { await api.sttStop(s.channel); } catch { /* best effort */ }
      startedSttRef.current = false;
    }
    await cleanup();
    setInterim({});
    setStt({ status: 'NOT_STARTED', busy: false });
    setPhase('left');
  }, []);

  const setTrackOn = useCallback(async (t, on) => {
    const client = clientRef.current;
    await t.setEnabled(on);
    if (on && client && !client.localTracks.includes(t)) await client.publish(t);
  }, []);

  const toggleMic = useCallback(async () => {
    const t = tracksRef.current.mic; if (!t) return;
    try { await setTrackOn(t, !micOn); setMicOn(!micOn); } catch (e) { notify('error', `Could not change the microphone: ${e.message}`); }
  }, [micOn, notify, setTrackOn]);

  const toggleCam = useCallback(async () => {
    try {
      let t = tracksRef.current.cam;
      if (!t) {
        const cameraId = sessionRef.current?.cameraId;
        t = await AgoraRTC.createCameraVideoTrack(cameraId ? { cameraId } : undefined);
        tracksRef.current.cam = t;
        await clientRef.current?.publish(t);
        setCamOn(true);
        return;
      }
      await setTrackOn(t, !camOn);
      setCamOn(!camOn);
    } catch (e) {
      notify('error', `Camera ${DEVICE_ERRORS[e.code] ?? 'is unavailable'}.`);
    }
  }, [camOn, notify, setTrackOn]);

  const startTranscription = useCallback(async () => {
    const s = sessionRef.current; if (!s) return;
    setStt((x) => ({ ...x, busy: true }));
    try {
      const r = await api.sttStart(s.channel);
      startedSttRef.current = true;
      sessionRef.current = { ...s, botUid: String(r.botUid) };
      setStt({ status: r.status ?? 'STARTING', busy: false, agentId: r.agentId });
      notify('info', r.reused ? 'Transcription was already running in this channel.' : 'Transcription started. Start talking: text appears in a few seconds.');
    } catch (e) {
      setStt((x) => ({ ...x, busy: false }));
      notify('error', `Could not start transcription: ${e.message}`);
    }
  }, [notify]);

  const stopTranscription = useCallback(async () => {
    const s = sessionRef.current; if (!s) return;
    setStt((x) => ({ ...x, busy: true }));
    try {
      await api.sttStop(s.channel);
      startedSttRef.current = false;
      setInterim({});
      setStt({ status: 'STOPPED', busy: false });
    } catch (e) {
      setStt((x) => ({ ...x, busy: false }));
      notify('error', `Could not stop transcription: ${e.message}`);
    }
  }, [notify]);

  useEffect(() => {
    if (phase !== 'joined' || !['STARTING', 'RUNNING', 'RECOVERING', 'IDLE'].includes(stt.status)) return;
    const t = setInterval(async () => {
      const s = sessionRef.current; if (!s) return;
      try {
        const r = await api.sttStatus(s.channel);
        setStt((x) => (x.status === r.status ? x : { ...x, status: r.status }));
        if (r.status === 'FAILED') notify('error', 'The transcription agent failed. Try starting it again.');
        if (r.status === 'NOT_STARTED' || r.status === 'STOPPED') setInterim({});
      } catch { /* transient */ }
    }, 8000);
    return () => clearInterval(t);
  }, [phase, stt.status, notify]);

  useEffect(() => {
    if (phase !== 'joined') return undefined;
    const t = setInterval(() => {
      const client = clientRef.current;
      const s = sessionRef.current;
      if (!client || !s) return;
      const next = {};
      const mic = tracksRef.current.mic;
      if (mic?.enabled && mic.getVolumeLevel() > 0.06) next[String(s.uid)] = true;
      for (const u of client.remoteUsers) {
        if (u.audioTrack && u.audioTrack.getVolumeLevel() > 0.06) next[String(u.uid)] = true;
      }
      setSpeaking((prev) => {
        const a = Object.keys(prev).sort().join();
        const b = Object.keys(next).sort().join();
        return a === b ? prev : next;
      });
    }, 300);
    return () => clearInterval(t);
  }, [phase]);

  useEffect(() => {
    AgoraRTC.onAutoplayFailed = () => setAudioBlocked(true);
    AgoraRTC.onMicrophoneChanged = (info) => {
      const mic = tracksRef.current.mic;
      if (info.state === 'INACTIVE' && mic && mic.getTrackLabel() === info.device.label) {
        notify('error', `Your microphone (${info.device.label}) was disconnected. Plug it back in or pick another one.`);
      } else if (info.state === 'ACTIVE') {
        notify('info', `Microphone connected: ${info.device.label}`);
      }
    };
    AgoraRTC.onCameraChanged = (info) => {
      const cam = tracksRef.current.cam;
      if (info.state === 'INACTIVE' && cam && cam.getTrackLabel() === info.device.label) {
        notify('error', `Your camera (${info.device.label}) was disconnected.`);
      }
    };
    const goOffline = () => { setOffline(true); notify('warning', 'You are offline. The call will reconnect when your internet is back.'); };
    const goOnline = () => { setOffline(false); notify('info', 'Back online.'); };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      AgoraRTC.onAutoplayFailed = undefined;
      AgoraRTC.onMicrophoneChanged = undefined;
      AgoraRTC.onCameraChanged = undefined;
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, [notify]);

  const enableAudio = useCallback(() => {
    for (const u of clientRef.current?.remoteUsers ?? []) u.audioTrack?.play();
    setAudioBlocked(false);
  }, []);

  useEffect(() => {
    const onUnload = () => {
      const s = sessionRef.current;
      if (s && startedSttRef.current) stopSttOnUnload(s.channel);
    };
    window.addEventListener('pagehide', onUnload);
    return () => window.removeEventListener('pagehide', onUnload);
  }, []);

  return {
    phase, connection, remoteUsers, names, notices, dismiss,
    micOn, camOn, hasMic, hasCam, toggleMic, toggleCam,
    stt, startTranscription, stopTranscription,
    segments, interim, speakerName,
    speaking, joinedAt, networkQuality, offline, audioBlocked, enableAudio,
    localVideoTrack: () => tracksRef.current.cam,
    session: () => sessionRef.current,
    join, leave,
  };
}

function joinErrorMessage(e) {
  const code = e?.code ?? '';
  if (code === 'CAN_NOT_GET_GATEWAY_SERVER' || /token/i.test(e?.message ?? '')) {
    return 'Agora rejected the token. Check AGORA_APP_ID and AGORA_APP_CERTIFICATE in server/.env (they must belong to the same project).';
  }
  if (/Failed to fetch|NetworkError|Load failed/i.test(e?.message ?? '')) {
    return 'Cannot reach the app server. Make sure `npm run dev` is running, then try again.';
  }
  if (code === 'INVALID_PARAMS') return 'Invalid channel or user settings.';
  if (code === 'NETWORK_ERROR' || code === 'NETWORK_TIMEOUT') return 'Network problem while joining. Check your connection and try again.';
  return `Could not join the call: ${e?.message ?? e}`;
}
