import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import AgoraRTC from 'agora-rtc-sdk-ng';
import { DEVICE_ERRORS, useCall } from './useCall.js';
import { api } from './api.js';
import { download, notesToMarkdown } from './notes.js';
import { CamIcon, CamOffIcon, CaptionsIcon, ExpandIcon, HangUpIcon, LinkIcon, MicIcon, MicOffIcon, MoonIcon, ShrinkIcon, SunIcon, TranscriptIcon } from './icons.jsx';
import './App.css';

const STT_LABEL = {
  NOT_STARTED: 'Off', STOPPED: 'Off', IDLE: 'Starting…', STARTING: 'Starting…',
  RUNNING: 'Live', RECOVERING: 'Reconnecting…', STOPPING: 'Stopping…', FAILED: 'Failed',
};
const PROVIDER_NAME = { gemini: 'Gemini', groq: 'Groq', extractive: 'Offline summarizer' };
const sttActive = (s) => ['IDLE', 'STARTING', 'RUNNING', 'RECOVERING'].includes(s);

const readPref = (key, fallback) => {
  try { const v = localStorage.getItem(key); return v === null ? fallback : v === 'true'; } catch { return fallback; }
};
const savePref = (key, value) => { try { localStorage.setItem(key, String(value)); } catch { return; } };

export default function App() {
  const call = useCall();
  const inCall = call.phase === 'joined';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="dot" />
          <strong>Meeting Notes</strong>
          <span className="muted">Agora RTC · STT · AI notes</span>
        </div>
        <div className="top-actions">
          {inCall ? <ConnectionPill state={call.connection} quality={call.networkQuality} offline={call.offline} /> : null}
          <ThemeToggle />
        </div>
      </header>

      <Notices items={call.notices} onDismiss={call.dismiss} />

      {call.phase === 'idle' || call.phase === 'joining' ? (
        <JoinScreen joining={call.phase === 'joining'} onJoin={call.join} />
      ) : (
        <main className="layout">
          <section className="stage">
            {inCall ? <CallView call={call} /> : <LeftCard />}
          </section>
          <aside className="side">
            <TranscriptPanel call={call} inCall={inCall} />
            <NotesPanel call={call} />
          </aside>
        </main>
      )}
    </div>
  );
}

function JoinScreen({ joining, onJoin }) {
  const [name, setName] = useState(() => { try { return localStorage.getItem('name') || ''; } catch { return ''; } });
  const [channel, setChannel] = useState(() => new URLSearchParams(location.search).get('channel') || 'demo');
  const [micOn, setMicOn] = useState(() => readPref('joinMic', true));
  const [camOn, setCamOn] = useState(() => readPref('joinCam', true));
  const [camError, setCamError] = useState(null);
  const [micError, setMicError] = useState(null);
  const [level, setLevel] = useState(0);
  const [devices, setDevices] = useState({ cams: [], mics: [] });
  const [cameraId, setCameraId] = useState('');
  const [microphoneId, setMicrophoneId] = useState('');
  const videoRef = useRef(null);
  const camRef = useRef(null);
  const micRef = useRef(null);
  const valid = name.trim().length > 0 && /^[A-Za-z0-9_-]{1,64}$/.test(channel);

  async function refreshDevices() {
    const [cams, mics] = await Promise.all([
      AgoraRTC.getCameras().catch(() => []),
      AgoraRTC.getMicrophones().catch(() => []),
    ]);
    setDevices({ cams, mics });
  }

  useEffect(() => {
    if (!camOn || joining) return undefined;
    let cancelled = false;
    let track = null;
    AgoraRTC.createCameraVideoTrack(cameraId ? { cameraId } : undefined)
      .then((t) => {
        if (cancelled) { t.close(); return; }
        track = t;
        camRef.current = t;
        setCamError(null);
        if (videoRef.current) t.play(videoRef.current, { mirror: true });
        refreshDevices();
      })
      .catch((e) => { if (!cancelled) setCamError(`Camera ${DEVICE_ERRORS[e.code] ?? 'is unavailable'}.`); });
    return () => {
      cancelled = true;
      if (track && camRef.current === track) { track.close(); camRef.current = null; }
    };
  }, [camOn, joining, cameraId]);

  useEffect(() => {
    if (joining) return undefined;
    let cancelled = false;
    let track = null;
    AgoraRTC.createMicrophoneAudioTrack(microphoneId ? { microphoneId } : undefined)
      .then((t) => {
        if (cancelled) { t.close(); return; }
        track = t;
        micRef.current = t;
        setMicError(null);
        refreshDevices();
      })
      .catch((e) => { if (!cancelled) setMicError(`Microphone ${DEVICE_ERRORS[e.code] ?? 'is unavailable'}.`); });
    return () => {
      cancelled = true;
      if (track && micRef.current === track) { track.close(); micRef.current = null; }
    };
  }, [joining, microphoneId]);

  useEffect(() => {
    if (!micOn) return undefined;
    const t = setInterval(() => setLevel(micRef.current?.getVolumeLevel() ?? 0), 120);
    return () => clearInterval(t);
  }, [micOn]);

  function toggleMic() { setMicOn((v) => { savePref('joinMic', !v); return !v; }); }
  function toggleCam() { setCamOn((v) => { savePref('joinCam', !v); return !v; }); }

  function submit(e) {
    e.preventDefault();
    try { localStorage.setItem('name', name.trim()); } catch { return; }
    const previewCam = camOn ? camRef.current : null;
    const previewMic = micRef.current;
    camRef.current = null;
    micRef.current = null;
    onJoin({ name: name.trim(), channel, micOn, camOn, previewCam, previewMic, cameraId: cameraId || null });
  }

  const showVideo = camOn && !camError;
  return (
    <div className="join-screen">
      <div className="preview-col">
        <div className="preview">
          <div ref={videoRef} className="video" hidden={!showVideo} />
          {!showVideo ? (
            <div className="preview-off">
              <Avatar name={name} />
              <p>{camError ?? 'Camera is off'}</p>
            </div>
          ) : null}
          {micOn && !micError ? (
            <div className="meter" aria-hidden="true"><span style={{ transform: `scaleX(${Math.min(1, level * 2.5)})` }} /></div>
          ) : null}
          <div className="preview-controls">
            <RoundButton on={micOn} onClick={toggleMic} label={micOn ? 'Turn off microphone' : 'Turn on microphone'} icon={micOn ? <MicIcon /> : <MicOffIcon />} />
            <RoundButton on={camOn} onClick={toggleCam} label={camOn ? 'Turn off camera' : 'Turn on camera'} icon={camOn ? <CamIcon /> : <CamOffIcon />} />
          </div>
        </div>
        <div className="device-row">
          <label className="device">
            <MicIcon />
            <select value={microphoneId} onChange={(e) => setMicrophoneId(e.target.value)} aria-label="Microphone" disabled={!devices.mics.length}>
              <option value="">{devices.mics.length ? 'Default microphone' : 'No microphone found'}</option>
              {devices.mics.filter((d) => d.deviceId && d.deviceId !== 'default').map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone'}</option>)}
            </select>
          </label>
          <label className="device">
            <CamIcon />
            <select value={cameraId} onChange={(e) => setCameraId(e.target.value)} aria-label="Camera" disabled={!devices.cams.length}>
              <option value="">{devices.cams.length ? 'Default camera' : 'No camera found'}</option>
              {devices.cams.filter((d) => d.deviceId && d.deviceId !== 'default').map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Camera'}</option>)}
            </select>
          </label>
        </div>
        {micError ? <p className="device-error" role="alert">{micError} Others will not hear you and you will not be transcribed. Check the browser&apos;s site permissions.</p> : null}
      </div>
      <form className="card join" onSubmit={submit}>
        <h1>Ready to join?</h1>
        <p className="muted">Talk with someone in the same channel, get a live transcript and turn it into meeting notes.</p>
        <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Juan" maxLength={40} autoFocus /></label>
        <label>Channel<input value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="demo" /></label>
        <p className="hint">You will join with the microphone {micOn ? 'on' : 'off'} and the camera {camOn ? 'on' : 'off'}.</p>
        <button className="btn primary" disabled={!valid || joining}>{joining ? 'Joining…' : 'Join call'}</button>
      </form>
    </div>
  );
}

function LeftCard() {
  return (
    <div className="card left-card">
      <h2>You left the call</h2>
      <p className="muted">The transcript is still here. Generate the meeting notes, or reload the page to join again.</p>
      <button className="btn" onClick={() => location.reload()}>Join another call</button>
    </div>
  );
}

function CallView({ call }) {
  const viewRef = useRef(null);
  const [immersive, setImmersive] = useState(false);
  const [showCaptions, setShowCaptions] = useState(true);
  const [idle, setIdle] = useState(false);
  const remotes = call.remoteUsers;
  const alone = remotes.length === 0;
  const channel = call.session()?.channel;

  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setImmersive(false); };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  useEffect(() => {
    if (!immersive) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setImmersive(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [immersive]);

  useEffect(() => {
    if (!immersive) return undefined;
    let t = setTimeout(() => setIdle(true), 3500);
    const wake = () => { setIdle(false); clearTimeout(t); t = setTimeout(() => setIdle(true), 3500); };
    const el = viewRef.current;
    el?.addEventListener('pointermove', wake);
    el?.addEventListener('pointerdown', wake);
    return () => { clearTimeout(t); el?.removeEventListener('pointermove', wake); el?.removeEventListener('pointerdown', wake); setIdle(false); };
  }, [immersive]);

  async function toggleFullscreen() {
    if (!immersive) {
      setImmersive(true);
      try { await viewRef.current?.requestFullscreen?.(); } catch { return; }
    } else {
      setImmersive(false);
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    }
  }

  return (
    <>
      <div className="meeting-info">
        <div className="meeting-meta">
          <span className="channel-name">{channel}</span>
          <span className="muted small"><CallTimer since={call.joinedAt} /> · {alone ? 'Waiting for others to join' : `${remotes.length + 1} people in the call`}</span>
        </div>
        <CopyButton text={inviteLink(channel)} label="Invite" icon={<LinkIcon />} title="Copy invite link" />
      </div>
      <div ref={viewRef} className={`call-view ${alone ? 'alone' : 'with-others'} ${immersive ? 'immersive' : ''} ${idle ? 'idle' : ''}`}>
        {!alone ? (
          <div className={`remotes n${Math.min(remotes.length, 4)}`}>
            {remotes.map((u) => (
              <RemoteTile key={u.uid} u={u} name={call.speakerName(u.uid)} speaking={!!call.speaking[String(u.uid)]} />
            ))}
          </div>
        ) : null}
        <LocalTile call={call} pip={!alone} />
        {immersive ? <div className="fs-meta"><b>{channel}</b> · <CallTimer since={call.joinedAt} /></div> : null}
        {immersive && showCaptions ? <CaptionsOverlay call={call} /> : null}
        {call.audioBlocked ? (
          <button type="button" className="audio-blocked" onClick={call.enableAudio}>Your browser blocked the call audio. Click to hear the others.</button>
        ) : null}
        {call.connection === 'RECONNECTING' || call.offline ? (
          <div className="reconnecting" role="status"><span className="spinner" />{call.offline ? 'You are offline. Waiting for the network…' : 'Reconnecting…'}</div>
        ) : null}
        <Controls
          call={call} immersive={immersive} onToggleFullscreen={toggleFullscreen}
          showCaptions={showCaptions} onToggleCaptions={() => setShowCaptions((v) => !v)}
        />
      </div>
    </>
  );
}

function CaptionsOverlay({ call }) {
  const ref = useRef(null);
  const interim = Object.entries(call.interim);
  const lines = call.segments.slice(-30);
  const status = call.stt.status;
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length, interim.length]);
  return (
    <div className="captions" aria-live="polite">
      <div className="captions-head">
        <span>Transcript</span>
        <span className={`dot-status ${status === 'RUNNING' ? 'on' : ''}`}>{STT_LABEL[status] ?? status}</span>
      </div>
      <div className="captions-lines" ref={ref}>
        {lines.length === 0 && interim.length === 0 ? (
          <p className="captions-empty">{sttActive(status) ? 'Listening…' : 'Transcription is off. Press the CC button to start it.'}</p>
        ) : null}
        {lines.map((l, i) => <p key={i}><b>{call.speakerName(l.speakerUid)}:</b> {l.text}</p>)}
        {interim.map(([uid, text]) => <p key={`i-${uid}`} className="interim"><b>{call.speakerName(uid)}:</b> {text}</p>)}
      </div>
    </div>
  );
}

function LocalTile({ call, pip }) {
  const ref = useRef(null);
  useEffect(() => {
    const t = call.localVideoTrack();
    if (t && call.camOn && ref.current) t.play(ref.current, { mirror: true });
    return () => t?.stop();
  }, [call.camOn, call.hasCam]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = call.session();
  return (
    <div className={`tile local ${pip ? 'pip' : 'main'} ${call.speaking[String(s?.uid)] ? 'speaking' : ''}`}>
      <div ref={ref} className="video" />
      {!call.hasCam || !call.camOn ? <Avatar name={s?.name} /> : null}
      <span className="label">{pip ? 'You' : `${s?.name} (you)`}{!call.micOn || !call.hasMic ? <MicOffBadge /> : null}</span>
    </div>
  );
}

function RemoteTile({ u, name, speaking }) {
  const ref = useRef(null);
  useEffect(() => {
    if (u.hasVideo && ref.current) u.user.videoTrack?.play(ref.current);
  }, [u.hasVideo, u.user]);
  return (
    <div className={`tile ${speaking ? 'speaking' : ''}`}>
      <div ref={ref} className="video" />
      {!u.hasVideo ? <Avatar name={name} /> : null}
      <span className="label">{name}{!u.hasAudio ? <MicOffBadge /> : null}</span>
    </div>
  );
}

function MicOffBadge() {
  return <span className="mic-off" aria-label="muted"><MicOffIcon /></span>;
}

function Avatar({ name }) {
  return <div className="avatar"><span>{(name || '?').trim().charAt(0).toUpperCase() || '?'}</span></div>;
}

function RoundButton({ on, onClick, label, icon, disabled, tone }) {
  return (
    <button type="button" className={`round ${on ? '' : 'off'} ${tone ?? ''}`} onClick={onClick} disabled={disabled} aria-label={label} title={label}>
      {icon}
    </button>
  );
}

const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

function CallTimer({ since }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const total = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  const h = Math.floor(total / 3600);
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return <span className="timer">{h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`}</span>;
}

function Controls({ call, immersive, onToggleFullscreen, showCaptions, onToggleCaptions }) {
  const active = sttActive(call.stt.status);
  const { toggleMic, toggleCam } = call;
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k === 'd') { e.preventDefault(); toggleMic(); }
      if (k === 'e') { e.preventDefault(); toggleCam(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleMic, toggleCam]);
  const micUsable = call.hasMic;
  const sttLabel = call.stt.busy ? (active ? 'Stopping transcription…' : 'Starting transcription…') : active ? 'Stop transcription' : 'Start transcription';
  return (
    <div className="controls" role="toolbar" aria-label="Call controls">
      <RoundButton
        on={call.micOn && micUsable} onClick={call.toggleMic} disabled={!micUsable}
        label={!micUsable ? 'No microphone' : `${call.micOn ? 'Mute' : 'Unmute'} microphone (${MOD}+D)`}
        icon={call.micOn && micUsable ? <MicIcon /> : <MicOffIcon />}
      />
      <RoundButton
        on={call.camOn && call.hasCam} onClick={call.toggleCam}
        label={`Turn ${call.camOn ? 'off' : 'on'} camera (${MOD}+E)`}
        icon={call.camOn && call.hasCam ? <CamIcon /> : <CamOffIcon />}
      />
      <button
        type="button" className={`round ${active ? 'active' : ''} ${call.stt.busy ? 'busy' : ''}`} disabled={call.stt.busy}
        onClick={active ? call.stopTranscription : call.startTranscription}
        aria-pressed={active} aria-label={sttLabel} title={sttLabel}
      >
        <CaptionsIcon />
      </button>
      {immersive ? (
        <button type="button" className={`round ${showCaptions ? 'active' : ''}`} onClick={onToggleCaptions}
          aria-pressed={showCaptions} aria-label={showCaptions ? 'Hide transcript' : 'Show transcript'} title={showCaptions ? 'Hide transcript' : 'Show transcript'}>
          <TranscriptIcon />
        </button>
      ) : null}
      <button type="button" className="round" onClick={onToggleFullscreen}
        aria-label={immersive ? 'Exit full screen' : 'Full screen'} title={immersive ? 'Exit full screen (Esc)' : 'Full screen'}>
        {immersive ? <ShrinkIcon /> : <ExpandIcon />}
      </button>
      <RoundButton on onClick={call.leave} label="Leave call" icon={<HangUpIcon />} tone="leave" />
    </div>
  );
}

function TranscriptPanel({ call, inCall }) {
  const linesRef = useRef(null);
  const interimEntries = Object.entries(call.interim);
  useEffect(() => {
    const el = linesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [call.segments.length, interimEntries.length]);
  const status = call.stt.status;
  return (
    <div className="card panel transcript">
      <div className="panel-head">
        <h2>Transcript</h2>
        {inCall ? <span className={`pill ${status === 'RUNNING' ? 'live' : status === 'FAILED' ? 'bad' : ''}`}>{STT_LABEL[status] ?? status}</span> : null}
      </div>
      <div className="lines" ref={linesRef}>
        {call.segments.length === 0 && interimEntries.length === 0 ? (
          <p className="empty">{inCall
            ? (sttActive(status) ? 'Listening… say something.' : 'Press “Start transcription” to begin.')
            : 'No transcript was captured in this call.'}</p>
        ) : null}
        {call.segments.map((s, i) => (
          <p key={i} className="line"><span className="time">{s.time}</span> <b>{call.speakerName(s.speakerUid)}:</b> {s.text}</p>
        ))}
        {interimEntries.map(([uid, text]) => (
          <p key={`i-${uid}`} className="line interim"><b>{call.speakerName(uid)}:</b> {text}</p>
        ))}
      </div>
    </div>
  );
}

function NotesPanel({ call }) {
  const [state, setState] = useState({ loading: false, error: null, notes: null, model: null, provider: null, fallbackReason: null });
  const segments = call.segments.map((s) => ({ speaker: call.speakerName(s.speakerUid).replace(' (you)', ''), text: s.text, time: s.time }));
  const canGenerate = segments.length > 0 && !state.loading;

  async function generate() {
    setState((x) => ({ ...x, loading: true, error: null }));
    try {
      const r = await api.summary(segments);
      setState({ loading: false, error: null, notes: r.notes, model: r.model, provider: r.provider, fallbackReason: r.fallbackReason });
    } catch (e) {
      setState((x) => ({ ...x, loading: false, error: e.message }));
    }
  }
  const md = state.notes ? notesToMarkdown(state.notes, segments) : '';

  return (
    <div className="card panel notes">
      <div className="panel-head">
        <h2>Meeting notes</h2>
        <button className="btn primary small" onClick={generate} disabled={!canGenerate}>
          {state.loading ? 'Generating…' : state.notes ? 'Regenerate' : 'Generate notes'}
        </button>
      </div>
      {state.error ? <p className="error">{state.error}</p> : null}
      {!state.notes && !state.error ? <p className="empty">{segments.length ? 'Ready when you are: notes are built from the final transcript lines.' : 'Notes appear here once there is a transcript.'}</p> : null}
      {state.notes ? (
        <div className="notes-body">
          {state.provider === 'extractive' && state.fallbackReason ? (
            <p className="fallback-note" role="status">
              No AI model was available, so these notes come from the offline summarizer (key sentences picked from the transcript).
              Press Regenerate to try again. <span className="muted small">Reason: {state.fallbackReason}</span>
            </p>
          ) : null}
          {state.provider !== 'extractive' && state.fallbackReason ? (
            <p className="muted small" role="status">Written by {PROVIDER_NAME[state.provider]} because the first model failed. <span className="reason">{state.fallbackReason}</span></p>
          ) : null}
          <h3>{state.notes.title}</h3>
          <p>{state.notes.summary}</p>
          <Section title="Key points" items={state.notes.key_points} />
          <Section title="Decisions" items={state.notes.decisions} />
          {state.notes.action_items.length ? (
            <>
              <h4>Action items</h4>
              <ul className="actions">
                {state.notes.action_items.map((a, i) => (
                  <li key={i}><span>{a.task}</span>{a.owner ? <em> — {a.owner}</em> : null}{a.due ? <small> · due {a.due}</small> : null}</li>
                ))}
              </ul>
            </>
          ) : null}
          <Section title="Open questions" items={state.notes.open_questions} />
          <div className="row">
            <CopyButton text={md} label="Copy Markdown" />
            <button className="btn small" onClick={() => download(`meeting-notes-${new Date().toISOString().slice(0, 10)}.md`, md)}>Download .md</button>
            <span className="muted small">Generated with {state.provider === 'extractive' ? 'the offline extractive summarizer' : `${PROVIDER_NAME[state.provider] ?? ''} · ${state.model}`}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Section({ title, items }) {
  if (!items?.length) return null;
  return (<><h4>{title}</h4><ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul></>);
}

function Notices({ items, onDismiss }) {
  const [fsEl, setFsEl] = useState(() => document.fullscreenElement);
  useEffect(() => {
    const onChange = () => setFsEl(document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  if (!items.length) return null;
  const list = (
    <div className="notices">
      {items.map((n) => (
        <div key={n.id} className={`notice ${n.tone}`} role={n.tone === 'error' ? 'alert' : 'status'}>
          <span>{n.text}</span>
          <button onClick={() => onDismiss(n.id)} aria-label="Dismiss">×</button>
        </div>
      ))}
    </div>
  );
  return fsEl ? createPortal(list, fsEl) : list;
}

function ConnectionPill({ state, quality, offline }) {
  if (offline) return <span className="pill bad">Offline</span>;
  if (state === 'CONNECTED' && quality >= 4) return <span className="pill warn" title="Video may freeze or drop">Poor connection</span>;
  const tone = state === 'CONNECTED' ? 'live' : state === 'RECONNECTING' || state === 'CONNECTING' ? 'warn' : 'bad';
  return <span className={`pill ${tone}`}>{state.toLowerCase()}</span>;
}

function inviteLink(channel) {
  return `${location.origin}${location.pathname}?channel=${encodeURIComponent(channel ?? '')}`;
}

function CopyButton({ text, label, icon, title }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt('Copy this:', text);
    }
  }
  return <button type="button" className="btn small" onClick={copy} title={title}>{icon}{copied ? 'Copied' : label}</button>;
}

function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme
    || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch { return; }
    setTheme(next);
  }
  const label = `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`;
  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-label={label} title={label}>
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}
