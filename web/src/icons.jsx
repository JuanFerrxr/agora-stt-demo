const base = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };

export const MicIcon = () => (
  <svg {...base}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0" /><path d="M12 18v3" /></svg>
);

export const MicOffIcon = () => (
  <svg {...base}><path d="M15 9.5V6a3 3 0 0 0-5.7-1.3" /><path d="M9 9v2a3 3 0 0 0 4.6 2.5" /><path d="M5 11a7 7 0 0 0 11.3 5.5" /><path d="M19 11a7 7 0 0 1-.6 2.8" /><path d="M12 18v3" /><path d="M3 3l18 18" /></svg>
);

export const CamIcon = () => (
  <svg {...base}><rect x="2.5" y="6" width="13" height="12" rx="2.5" /><path d="M15.5 10.5 21 7v10l-5.5-3.5z" /></svg>
);

export const CamOffIcon = () => (
  <svg {...base}><path d="M8.5 6h4.5a2.5 2.5 0 0 1 2.5 2.5V12" /><path d="M15.5 15.5V16a2.5 2.5 0 0 1-2.5 2H5a2.5 2.5 0 0 1-2.5-2.5v-7A2.5 2.5 0 0 1 4.5 6.1" /><path d="M15.5 10.5 21 7v10l-3-1.9" /><path d="M3 3l18 18" /></svg>
);

export const CaptionsIcon = () => (
  <svg {...base}><rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M10.5 10.2a2.2 2.2 0 1 0 0 3.6" /><path d="M17 10.2a2.2 2.2 0 1 0 0 3.6" /></svg>
);

export const HangUpIcon = () => (
  <svg {...base} width={28} height={28}><path d="M3 14.5c5-4.7 13-4.7 18 0l-2.6 2.6-3.2-1.6.1-2.6c-2.2-.8-4.4-.8-6.6 0l.1 2.6-3.2 1.6z" fill="currentColor" stroke="none" /></svg>
);

export const SunIcon = () => (
  <svg {...base} width={18} height={18}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
);

export const MoonIcon = () => (
  <svg {...base} width={18} height={18}><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z" /></svg>
);

export const LinkIcon = () => (
  <svg {...base} width={16} height={16}><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
);

export const ExpandIcon = () => (
  <svg {...base}><path d="M4 9V4h5" /><path d="M20 9V4h-5" /><path d="M4 15v5h5" /><path d="M20 15v5h-5" /></svg>
);

export const ShrinkIcon = () => (
  <svg {...base}><path d="M9 4v5H4" /><path d="M15 4v5h5" /><path d="M9 20v-5H4" /><path d="M15 20v-5h5" /></svg>
);

export const TranscriptIcon = () => (
  <svg {...base}><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9h8" /><path d="M8 12h5" /></svg>
);
