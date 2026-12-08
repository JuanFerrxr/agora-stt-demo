import { useEffect, useRef, useState } from 'react';
import { useCall } from './useCall.js';
import { api } from './api.js';
import { download, notesToMarkdown } from './notes.js';
import './App.css';

const STT_LABEL = {
  NOT_STARTED: 'Off', STOPPED: 'Off', IDLE: 'Starting…', STARTING: 'Starting…',
  RUNNING: 'Live', RECOVERING: 'Reconnecting…', STOPPING: 'Stopping…', FAILED: 'Failed',
};
const sttActive = (s) => ['IDLE', 'STARTING', 'RUNNING', 'RECOVERING'].includes(s);

export default function App() {
  const call = useCall();
  const inCall = call.phase === 'joined';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="dot" />
          <strong>Meeting Notes</strong>
          <span className="muted">Agora RTC · STT · Gemini</span>
        </div>
        {inCall ? <ConnectionPill state={call.connection} /> : null}
      </header>

      <Notices items={call.notices} onDismiss={call.dismiss} />

      {call.phase === 'idle' || call.phase === 'joining' ? (
        <JoinForm joining={call.phase === 'joining'} onJoin={call.join} />
      ) : (
        <main className="layout">
          <section className="stage">
            {inCall ? <VideoGrid call={call} /> : <LeftCard />}
            {inCall ? <Controls call={call} /> : null}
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

function JoinForm({ joining, onJoin }) {
  const [name, setName] = useState(() => localStorage.getItem('name') || '');
  const [channel, setChannel] = useState(() => new URLSearchParams(location.search).get('channel') || 'demo');
  const valid = name.trim().length > 0 && /^[A-Za-z0-9_-]{1,64}$/.test(channel);
  return (
    <form className="card join" onSubmit={(e) => { e.preventDefault(); localStorage.setItem('name', name.trim()); onJoin({ name: name.trim(), channel }); }}>
      <h1>Join a call</h1>
      <p className="muted">Talk with someone in the same channel, get a live transcript and turn it into meeting notes.</p>
      <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Juan" maxLength={40} autoFocus /></label>
      <label>Channel<input value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="demo" /></label>
      <p className="hint">Open this page in a second browser or device with the same channel to talk to yourself.</p>
      <button className="btn primary" disabled={!valid || joining}>{joining ? 'Joining…' : 'Join call'}</button>
    </form>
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

function VideoGrid({ call }) {
  const tiles = [{ local: true }, ...call.remoteUsers.map((u) => ({ remote: u }))];
  return (
    <div className={`grid n${Math.min(tiles.length, 4)}`}>
      {tiles.map((t) => t.local
        ? <LocalTile key="local" call={call} />
        : <RemoteTile key={t.remote.uid} u={t.remote} name={call.speakerName(t.remote.uid)} speaking={!!call.interim[String(t.remote.uid)]} />)}
      {call.remoteUsers.length === 0 ? <div className="tile waiting"><p>Waiting for someone to join channel <b>{call.session()?.channel}</b>…</p></div> : null}
    </div>
  );
}

function LocalTile({ call }) {
  const ref = useRef(null);
  useEffect(() => {
    const t = call.localVideoTrack();
    if (t && call.camOn && ref.current) t.play(ref.current, { mirror: true });
    return () => t?.stop();
  }, [call.camOn, call.hasCam]); // eslint-disable-line react-hooks/exhaustive-deps
  const s = call.session();
  return (
    <div className={`tile ${call.interim[String(s?.uid)] ? 'speaking' : ''}`}>
      <div ref={ref} className="video" />
      {!call.hasCam || !call.camOn ? <Avatar name={s?.name} /> : null}
      <span className="label">{s?.name} (you){!call.micOn || !call.hasMic ? ' · muted' : ''}</span>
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
      <span className="label">{name}{!u.hasAudio ? ' · muted' : ''}</span>
    </div>
  );
}

function Avatar({ name }) {
  return <div className="avatar"><span>{(name || '?').trim().charAt(0).toUpperCase()}</span></div>;
}

function Controls({ call }) {
  const active = sttActive(call.stt.status);
  return (
    <div className="controls">
      <button className={`btn ${call.micOn && call.hasMic ? '' : 'off'}`} onClick={call.toggleMic} disabled={!call.hasMic}>
        {call.hasMic ? (call.micOn ? 'Mute mic' : 'Unmute mic') : 'No mic'}
      </button>
      <button className={`btn ${call.camOn && call.hasCam ? '' : 'off'}`} onClick={call.toggleCam} disabled={!call.hasCam}>
        {call.hasCam ? (call.camOn ? 'Stop camera' : 'Start camera') : 'No camera'}
      </button>
      {active
        ? <button className="btn" onClick={call.stopTranscription} disabled={call.stt.busy}>Stop transcription</button>
        : <button className="btn primary" onClick={call.startTranscription} disabled={call.stt.busy}>{call.stt.busy ? 'Starting…' : 'Start transcription'}</button>}
      <button className="btn danger" onClick={call.leave}>Leave</button>
    </div>
  );
}

function TranscriptPanel({ call, inCall }) {
  const endRef = useRef(null);
  const interimEntries = Object.entries(call.interim);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [call.segments.length, interimEntries.length]);
  const status = call.stt.status;
  return (
    <div className="card panel transcript">
      <div className="panel-head">
        <h2>Transcript</h2>
        {inCall ? <span className={`pill ${status === 'RUNNING' ? 'live' : status === 'FAILED' ? 'bad' : ''}`}>{STT_LABEL[status] ?? status}</span> : null}
      </div>
      <div className="lines">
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
        <div ref={endRef} />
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
              Gemini was unavailable, so these notes come from the offline summarizer (key sentences picked from the transcript).
              Press Regenerate to try Gemini again. <span className="muted small">Reason: {state.fallbackReason}</span>
            </p>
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
            <button className="btn small" onClick={() => navigator.clipboard?.writeText(md)}>Copy Markdown</button>
            <button className="btn small" onClick={() => download(`meeting-notes-${new Date().toISOString().slice(0, 10)}.md`, md)}>Download .md</button>
            <span className="muted small">Generated with {state.provider === 'extractive' ? 'the offline extractive summarizer' : state.model}</span>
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
  if (!items.length) return null;
  return (
    <div className="notices">
      {items.map((n) => (
        <div key={n.id} className={`notice ${n.tone}`} role={n.tone === 'error' ? 'alert' : 'status'}>
          <span>{n.text}</span>
          <button onClick={() => onDismiss(n.id)} aria-label="Dismiss">×</button>
        </div>
      ))}
    </div>
  );
}

function ConnectionPill({ state }) {
  const tone = state === 'CONNECTED' ? 'live' : state === 'RECONNECTING' || state === 'CONNECTING' ? 'warn' : 'bad';
  return <span className={`pill ${tone}`}>{state.toLowerCase()}</span>;
}
