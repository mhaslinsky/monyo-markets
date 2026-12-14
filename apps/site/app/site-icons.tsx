const outlines = {
  markets: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.8" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.8" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.8" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.8" /></>,
  results: <path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0zM7.5 6H4.5a3 3 0 0 0 3 4.2M16.5 6h3a3 3 0 0 1-3 4.2M12 13.5V17M8.5 20.5h7M9.5 17h5" />,
  leaderboard: <path d="M2.5 20.5h19M4 20.5v-6h5v6M9 20.5V9h6v11.5M15 20.5v-8h5v8" />,
  me: <><circle cx="12" cy="8" r="4" /><path d="M4 21c.9-4.3 4.2-6.5 8-6.5s7.1 2.2 8 6.5" /></>,
  admin: <path d="M12 21s7-3 7-10V5l-7-2-7 2v6c0 7 7 10 7 10ZM9 12l2 2 4-4" />,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2" /></>,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  parlay: <><rect x="7" y="3" width="10" height="7" rx="2" /><rect x="7" y="14" width="10" height="7" rx="2" /><path d="M12 10v4" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></>,
  lock: <><rect x="5" y="11" width="14" height="10" rx="2.5" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  slack: <path d="M9.5 3.5 7.5 20.5M16.5 3.5l-2 17M4 8.5h16.5M3.5 15.5H20" />,
  excluded: <><circle cx="12" cy="12" r="8.5" /><path d="M6 6l12 12" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="2.7" /></>,
  tag: <><path d="M3 12 12 3h8v8l-9 10z" /><circle cx="17" cy="6.5" r="1" /></>,
  palette: <><circle cx="8" cy="8" r="4" /><circle cx="16" cy="8" r="4" /><circle cx="12" cy="15" r="4" /></>,
  frame: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5.8" /></>,
  coinFlip: <><ellipse cx="11" cy="10" rx="6" ry="8" transform="rotate(40 11 10)" /><path d="m8 21 2-3m4 3 2-4" /></>,
  bolt: <path d="m3 17 7-8 3 3 8-9-6 13-4-3-8 8z" />,
  house: <path d="m2 11 10-8 10 8M5 10v10h14V10m-9 10v-6h4v6" />,
  shop: <path d="M4 7h16l1 14H3zM8 8V6a4 4 0 0 1 8 0v2" />,
  check: <path d="m5 12 4 4L19 6" />,
  wear: <path d="m9 4-5 2-3 5 4 2 2-2v10h10V11l2 2 4-2-3-5-5-2a3 3 0 0 1-6 0Z" />,
  settings: <><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></>,
};

export function Icon({ name }: { name: keyof typeof outlines }) {
  return <svg className="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{outlines[name]}</svg>;
}

export function Coin() {
  return <svg className="i i-coin" viewBox="0 0 24 24" aria-hidden="true">
    <CoinMark />
  </svg>;
}

export function CoinMark() {
  return <>
    <circle cx="12" cy="12" r="10.5" fill="#ffc83d" stroke="#c98a00" strokeWidth="1.4" />
    <circle cx="12" cy="12" r="7.4" fill="none" stroke="#d89a00" strokeWidth="1.2" />
    <path d="M8.2 15.6V8.6l3.8 4.3 3.8-4.3v7" fill="none" stroke="#6b4600" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" />
  </>;
}

export function Flame() {
  return <svg className="i" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12.6 2.2c.5 3 2.4 4.4 3.9 6.2 1.4 1.6 2.3 3.4 2.3 5.5a6.8 6.8 0 0 1-13.6 0c0-2.9 1.5-4.9 3-6.2.1 1.8.8 3 2.1 3.7-.4-3.6.5-6.7 2.3-9.2z" />
  </svg>;
}
