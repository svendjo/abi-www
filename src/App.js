import React, { useState, useEffect, useRef, useCallback } from 'react';
import './App.css';
import { apiBase } from './config';
import Tournament from './Tournament';
import { readParam, writeParams } from './urlState';
import { CameraButton } from './PhotoButtons';
import { downloadIBF, downloadXLSX } from './download';
import matrixTL from './assets/background-matrix-tl.jpg';
import matrixTR from './assets/background-matrix-tr.jpg';

// Backgrounds the "glitch" flicks to (see the glitch effect below). The default
// background.jpg lives in CSS and isn't in here -- these are the brief overrides.
// background-teeth-bt.jpg is kept in assets but out of the rotation.
const BG_VARIANTS = [matrixTL, matrixTR];

// Server endpoints; the host comes from the active environment (see config.js).
const UPLOAD_URL = `${apiBase}/practice/upload`;
const READ_URL = `${apiBase}/practice/read`;
const ACCEPT_URL = `${apiBase}/practice/accept`;
const DECLINE_URL = `${apiBase}/practice/decline`;
const SUBMIT_URL = `${apiBase}/practice/feedback`;
const VERIFY_URL = `${apiBase}/practice/verify`;
const REQUEST_CODE_URL = `${apiBase}/auth/request-code`;
const VERIFY_CODE_URL = `${apiBase}/auth/verify`;
const PROFILE_URL = `${apiBase}/auth/profile`;

// Decline-dialog "glitch" bars: varied thickness (h, px), length (w, %), vertical
// position/spacing (top, %) and x start (left, %); v picks one of 3 x-shift variants.
const GLITCH_BARS = [
  { top: 5,  h: 3,  left: 0,  w: 34, v: 0, c: 'rgba(106,150,81,0.55)' },
  { top: 12, h: 10, left: 26, w: 58, v: 1, c: 'rgba(174,221,143,0.60)' },
  { top: 18, h: 2,  left: 58, w: 42, v: 2, c: 'rgba(106,150,81,0.50)' },
  { top: 28, h: 15, left: 0,  w: 70, v: 0, c: 'rgba(106,150,81,0.60)' },
  { top: 36, h: 4,  left: 44, w: 30, v: 2, c: 'rgba(174,221,143,0.50)' },
  { top: 45, h: 7,  left: 8,  w: 92, v: 1, c: 'rgba(106,150,81,0.55)' },
  { top: 54, h: 12, left: 52, w: 48, v: 0, c: 'rgba(174,221,143,0.62)' },
  { top: 61, h: 2,  left: 0,  w: 46, v: 2, c: 'rgba(106,150,81,0.45)' },
  { top: 70, h: 6,  left: 30, w: 64, v: 1, c: 'rgba(106,150,81,0.58)' },
  { top: 78, h: 16, left: 12, w: 52, v: 0, c: 'rgba(174,221,143,0.60)' },
  { top: 88, h: 3,  left: 50, w: 50, v: 2, c: 'rgba(106,150,81,0.50)' },
  { top: 94, h: 8,  left: 20, w: 40, v: 1, c: 'rgba(174,221,143,0.55)' },
];

// Remember T&C acceptance in a cookie so the user only accepts once.
const TERMS_COOKIE = 'balutEyeTermsAccepted';

function hasAcceptedTerms() {
  return document.cookie.split('; ').includes(`${TERMS_COOKIE}=1`);
}

function storeTermsAcceptance(accepted) {
  if (accepted) {
    const oneYear = 60 * 60 * 24 * 365;
    document.cookie = `${TERMS_COOKIE}=1; max-age=${oneYear}; path=/; SameSite=Lax`;
  } else {
    document.cookie = `${TERMS_COOKIE}=; max-age=0; path=/; SameSite=Lax`;
  }
}

// The session token from /auth/verify. localStorage rather than a cookie: this page
// is served from baluteye.com and the API from api.baluteye.com, so a cookie would have to
// be SameSite=None; Secure AND paired with an explicit CORS origin list on the server
// -- the token rides in an Authorization header instead. It survives tab closes and
// restarts, matching the 30-day session the server issues. The trade is that any
// script running on this page can read it, which is the standard cost of not using an
// httpOnly cookie; acceptable while a session grants nothing but identity.
const SESSION_KEY = 'balutEyeSession';

function storedSession() {
  // Safari in private mode throws on localStorage access rather than returning null.
  try {
    return localStorage.getItem(SESSION_KEY) || null;
  } catch (e) {
    return null;
  }
}

// Every /practice route is members-only, so every call to it carries the token.
function authHeaders() {
  return { Authorization: `Bearer ${storedSession()}` };
}

// A /practice answer that means the session is gone: the token expired (or the signing
// secret rotated) while the page was open -> 401, or the member was taken off the
// whitelist -> 403. The same two statuses the /auth/profile check on load drops.
const sessionRefused = (res) => res.status === 401 || res.status === 403;

// A signed-in member's settings (see abi-server/settings.py): kept in this browser --
// one copy per device -- and sent with every /read (Practice is members-only). Keys
// match the server's, so the object goes up as-is.
const SETTINGS_KEY = 'balutEyeSettings';
const DEFAULT_SETTINGS = {
  // Strikes are read as zero in Score/Points columns (but may be disallowed through
  // a user setting) -- this is that setting.
  allow_score_points_strikes: true,
  // A blank Score/Points cell takes its computed value (flagged as a warning) instead
  // of refusing the card as incomplete. Game and Jackpot cells must still be filled.
  allow_score_points_empty: true,
  // "Fixed photo orientation": single scorecards are photographed in landscape and
  // double scorecards in portrait, so the orientation check is skipped (~3 s faster).
  // Off by default: wrong for portrait-format single cards (BUDABAL, America's Cup)
  // shot sideways.
  fixed_orientation: false,
};

function storedSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { ...DEFAULT_SETTINGS, ...(saved && typeof saved === 'object' ? saved : {}) };
  } catch (e) {
    return { ...DEFAULT_SETTINGS };   // storage unavailable or corrupt: defaults
  }
}

// Single or double scorecard: the member picks it before reading (it is sent with
// every /read as `variant`). The URL keeps it (?variant=double); without one, Single.
function urlVariant() {
  return readParam('variant') === 'double' ? 'double' : 'single';
}

// One file for a double card: Sheet A, Sheet B and the results box, stacked.
function doubleCardRows(grids, results) {
  const blank = Array(8).fill('');
  const total = (k) => results.reduce((sum, r) => sum + (r ? r[k] : 0), 0);
  return [
    ['Sheet A', ...Array(7).fill('')], ...grids[0], blank,
    ['Sheet B', ...Array(7).fill('')], ...grids[1], blank,
    ['', 'Score', 'Points', 'Baluts'],
    ...results.map((r, i) => [`Sheet ${'AB'[i]}`, r?.score ?? '', r?.points ?? '', r?.baluts ?? '']),
    ['Total', total('score'), total('points'), total('baluts')],
  ];
}

// The results box under a double card's sheets: Score / Points / Baluts for each sheet
// and the total, computed by the server from the games and jackpots -- never read.
const ResultsBox = ({ results }) => {
  if (!results) return null;
  const total = (k) => results.reduce((sum, r) => sum + (r ? r[k] : 0), 0);
  return (
    <table className="results-box">
      <thead><tr><th /><th>Score</th><th>Points</th><th>Baluts</th></tr></thead>
      <tbody>
        {results.map((r, i) => (
          <tr key={i}><th>Sheet {'AB'[i]}</th><td>{r?.score}</td><td>{r?.points}</td><td>{r?.baluts}</td></tr>
        ))}
        <tr className="total"><th>Total</th><td>{total('score')}</td><td>{total('points')}</td><td>{total('baluts')}</td></tr>
      </tbody>
    </table>
  );
};

function storeSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (e) {
    /* storage unavailable -- the setting just won't outlive the page */
  }
}

function storeSession(token) {
  try {
    if (token) localStorage.setItem(SESSION_KEY, token);
    else localStorage.removeItem(SESSION_KEY);
  } catch (e) {
    /* storage unavailable -- the session just won't outlive the page */
  }
}

// abi-server's error bodies are `{detail: "..."}` or `{detail: {message, ...}}`
// depending on the endpoint; pull something showable out of either shape.
async function errorMessage(response, fallback) {
  try {
    const { detail } = await response.json();
    if (typeof detail === 'string') return detail;
    if (detail && typeof detail === 'object' && detail.message) return detail.message;
  } catch (e) {
    /* non-JSON error body */
  }
  return fallback;
}

// The edit grid holds every cell as a string ('' for blank); convert integer cells
// back to numbers so a submitted correction matches the shape of a server-read grid
// (numbers for scores/points, 'x'/'-' and labels left as text). Used to promote the
// corrected edit grid into `grid` so the accept dialog renders and exports it.
function toGridValue(v) {
  if (v === '' || v == null) return '';
  const s = String(v).trim();
  return /^-?\d+$/.test(s) ? Number(s) : v;
}

// Strike columns (0-indexed): the four game cells (1-4) and the Jackpot column (6) --
// where a strike is legal (matches scorecard.strikes_allowed for the editable cells).
// In the decline editor these cells show an "x" strike-picker bubble on focus and
// block a typed standalone 0 (0 isn't a legal value there; a strike is "x"). The Score
// (5) and Points (7) columns take a real 0 / negative and get no bubble.
const STRIKE_COLS = new Set([1, 2, 3, 4, 6]);


// Heavier outline around the S0:J7 block -- the Score (S) and Jackpot (J) columns,
// from the header row 0 down through the Balut row 7. (Cells are named column letter
// Z A B C D S J P, then row number 0-9 -- see abi-server/scorecard.py; in code a cell
// is the index pair r, c.) Same green as the
// rest of the grid (yellow is reserved for warning highlights).
function blockBorder(r, c) {
  if (r > 7 || (c !== 5 && c !== 6)) return undefined;
  const heavy = '3px solid #6a9651';
  const style = {};
  if (r === 0) style.borderTop = heavy;
  if (r === 7) style.borderBottom = heavy;
  if (c === 5) style.borderLeft = heavy;
  if (c === 6) style.borderRight = heavy;
  return style;
}

// The two totals rows carry a long label that needs a whole line: merge Z8-D8
// into one cell for "Total Score" and Z9-J9 into one for "Points - Grand Total".
// `cellSpan` gives the colSpan of the surviving (first) cell; `isMergedAway` marks
// the empty cells that span swallows so the render loop skips them.
function cellSpan(r, c) {
  if (r === 8 && c === 0) return 5;  // Z8 covers Z8-D8 ("Total Score")
  if (r === 9 && c === 0) return 7;  // Z9 covers Z9-J9 ("Points - Grand Total")
  return undefined;
}
function isMergedAway(r, c) {
  return (r === 8 && c >= 1 && c <= 4) || (r === 9 && c >= 1 && c <= 6);
}

// `warned` / `errored` are Sets of "r,c" keys for cells a consistency check flags:
// warnings draw a narrow yellow box around the number, errors a red one. Errors take
// precedence when a cell is in both. Shown in all three result dialogs.
const ResultTable = ({ grid, warned, errored }) => {
  return (
    <table className="result-table">
      <tbody>
        {grid.map((row, r) => (
          <tr key={r}>
            {row.map((value, c) => {
              if (isMergedAway(r, c)) return null;
              const key = `${r},${c}`;
              const cls = errored?.has(key) ? 'error-box' : warned?.has(key) ? 'warn-box' : null;
              return (
                <td key={c} colSpan={cellSpan(r, c)} style={blockBorder(r, c)}>
                  {cls ? <span className={cls}>{value}</span> : value}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

// Only cells the server marks as handwritten (the `editable` mask) become inputs;
// printed labels and always-blank cells stay static text. Flagged cells get a
// coloured frame (on the input, or a box around static text): yellow for a warning,
// red for an error (error wins when a cell is in both).
const EditableTable = ({ editGrid, editable, onCell, warned, errored, focusedCell, onFocusCell }) => {
  return (
    <table className="result-table editable">
      <tbody>
        {editGrid.map((row, r) => (
          <tr key={r}>
            {row.map((value, c) => {
              if (isMergedAway(r, c)) return null;
              const key = `${r},${c}`;
              const isErrored = errored?.has(key);
              const isWarned = warned?.has(key);
              const inputCls = isErrored ? 'error' : isWarned ? 'warn' : undefined;
              const boxCls = isErrored ? 'error-box' : isWarned ? 'warn-box' : null;
              return (
                <td key={c} colSpan={cellSpan(r, c)} style={blockBorder(r, c)}
                    className={editable?.[r]?.[c] ? 'edit-cell' : undefined}>
                  {editable?.[r]?.[c] ? (
                    <>
                      <input
                        type="text"
                        // The Points column (index 7: P1-P9) can be negative, and
                        // iOS's numeric pad has no minus key -- give it the standard
                        // keyboard (which does). Every other editable cell is unsigned.
                        inputMode={c === 7 ? 'text' : 'numeric'}
                        className={inputCls}
                        value={value}
                        onChange={(e) => onCell(r, c, e.target.value)}
                        // Selecting a cell clears it, so you can just type the correct
                        // value (or tap the x bubble) instead of deleting first.
                        onFocus={() => { onFocusCell(`${r},${c}`); onCell(r, c, ''); }}
                        onBlur={() => onFocusCell((f) => (f === `${r},${c}` ? null : f))}
                        aria-label={`row ${r + 1} column ${c + 1}`}
                      />
                      {/* Strike-picker bubble: only on a focused game/Jackpot cell. It
                          writes an "x" strike -- handy on a phone numpad that has no x.
                          pointerDown fires before the input's blur; preventDefault keeps
                          the input focused so the tap registers and the bubble stays. */}
                      {STRIKE_COLS.has(c) && focusedCell === `${r},${c}` && (
                        <button
                          type="button"
                          className="strike-balloon"
                          onPointerDown={(e) => { e.preventDefault(); onCell(r, c, 'x'); }}
                          aria-label="Mark this cell a strike"
                          title="Strike"
                        >
                          x
                        </button>
                      )}
                    </>
                  ) : boxCls ? (
                    <span className={boxCls}>{value}</span>
                  ) : (
                    value
                  )}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
};

// Login control -- top-right of the main page, immediately left of the (i) badge.
// Shares the badge's outlined-dark treatment so the corner reads as one group (the
// way the camera button matches "Read scorecard"). Anchored by its right edge in
// CSS, so it stays flush against the (i) and grows leftward when the label swaps
// between the word and the signed-in 👤.
// A tumbling die, centred over everything, for as long as a read is in flight. One
// request covers both readers -- the server asks Grok itself when Balut Eye can't read
// the card -- so the face stays ABI throughout and the caption mentions both.
const ReaderSpinner = () => {
  // The wordmark takes the ONE face -- a single big pip is the one spot on a die
  // with room for a word, and it leaves every other face a correct pip count. The
  // opposite pairs still sum to seven: front(1)/back(6), right(3)/left(4),
  // top(2)/bottom(5).
  const faces = [
    ['f-back', 6], ['f-right', 3], ['f-left', 4],
    ['f-top', 2], ['f-bottom', 5],
  ];
  return (
    <div className="reader-spinner-scrim" role="status" aria-live="polite">
      <div className="reader-die">
        {faces.map(([cls, pips]) => (
          <div key={cls} className={`reader-die-face ${cls}`}>
            {Array.from({ length: pips }, (_, i) => (
              <span key={i} className="reader-pip" style={PIP_CELLS[pips][i]} />
            ))}
          </div>
        ))}
        <div className="reader-die-face f-front wordmark abi">ABI</div>
      </div>
      <p className="reader-spinner-caption">
        Reading your scorecard…
        <span className="sub">
          If Balut Eye can't read it, Grok takes a second look — that can take a little longer.
        </span>
      </p>
    </div>
  );
};

// Where each pip sits on a 3x3 face, by pip count -- the standard die layout.
const PIP_CELLS = {
  2: [{ gridArea: '1 / 1' }, { gridArea: '3 / 3' }],
  3: [{ gridArea: '1 / 1' }, { gridArea: '2 / 2' }, { gridArea: '3 / 3' }],
  4: [{ gridArea: '1 / 1' }, { gridArea: '1 / 3' }, { gridArea: '3 / 1' }, { gridArea: '3 / 3' }],
  5: [{ gridArea: '1 / 1' }, { gridArea: '1 / 3' }, { gridArea: '2 / 2' },
      { gridArea: '3 / 1' }, { gridArea: '3 / 3' }],
  6: [{ gridArea: '1 / 1' }, { gridArea: '1 / 3' }, { gridArea: '2 / 1' },
      { gridArea: '2 / 3' }, { gridArea: '3 / 1' }, { gridArea: '3 / 3' }],
};

const LoginButton = ({ loggedIn, onClick }) => (
  <button
    type="button"
    className={`login-button${loggedIn ? ' logged-in' : ''}`}
    onClick={onClick}
    aria-label={loggedIn ? 'Account' : 'Log in'}
    title={loggedIn ? 'Account' : 'Log in'}
  >
    {loggedIn ? '👤' : 'Login'}
  </button>
);

// A small green "i" info badge that toggles a popover with an explanation. Sits
// inside a view at the top-right corner (mirrors the corner dice on the left).
const InfoButton = ({ children }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="info">
      <button
        type="button"
        className="info-button"
        aria-label="What is this?"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        i
      </button>
      {open && (
        <div className="info-popover" role="dialog" aria-label="Help">
          <button
            type="button"
            className="info-popover-close"
            aria-label="Close"
            onClick={() => setOpen(false)}
          >
            ×
          </button>
          {children}
        </div>
      )}
    </div>
  );
};

function App() {
  const [image, setImage] = useState(null);
  // The read card: one grid per sheet (a single card has one, a double card two --
  // Sheet A and Sheet B). Every per-sheet state below is an array in sheet order.
  const [grids, setGrids] = useState(null);
  const [variant, setVariant] = useState(urlVariant);       // the variant to read next
  const chooseVariant = (v) => setVariant(v);
  const [results, setResults] = useState(null);             // per sheet {points, score, baluts}
  const [editResults, setEditResults] = useState(null);     // the same, for the edit copy
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(false);
  // Result modal: shown after a successful read.
  const [showResult, setShowResult] = useState(false);
  const [feedbackMode, setFeedbackMode] = useState('none'); // 'none' | 'up' | 'down'
  const [editGrids, setEditGrids] = useState(null);         // working copies for 'down'
  const [editables, setEditables] = useState(null);         // which cells may be edited
  const [focusedCell, setFocusedCell] = useState(null);     // "r,c" of the focused edit input (drives the strike bubble)
  // Consistency issues come from two places and must not be conflated. `read*` are
  // the issues in the grid the READ and ACCEPT dialogs render (from /read, or from
  // /verify once a correction is submitted and promoted into `grid`); they gate 👍.
  // `edit*` track the live edit grid via /verify on every keystroke; they gate Submit.
  // Sharing one set let a user clear the red in the decline panel, press Back, and
  // then accept the still-broken original read.
  const [readWarningCells, setReadWarningCells] = useState([[]]);   // per sheet
  const [readErrorCells, setReadErrorCells] = useState([[]]);
  const [editWarningCells, setEditWarningCells] = useState([[]]);
  const [editErrorCells, setEditErrorCells] = useState([[]]);
  const [rotation, setRotation] = useState(0);              // OSD rotation (deg CW) the server applied
  const [previewSrc, setPreviewSrc] = useState(null);       // photo re-oriented to match the read
  const editSeededRef = useRef(false);                      // skip re-verifying the initial /read grid
  const [resultId, setResultId] = useState(null);           // server folder id for this read
  const [submitState, setSubmitState] = useState('idle');   // 'idle'|'saving'|'done'|'error'
  // Flow state, shared by the three result dialogs: 'opened' until the user either
  // accepts (👍) or submits a correction, then 'submitted' -- a one-way latch (only a
  // fresh read resets it). In 'submitted' the accept dialog's Back button is disabled.
  const [flowState, setFlowState] = useState('opened');     // 'opened' | 'submitted'
  // Terms & conditions: initialise from the cookie so returning users skip it.
  const [accepted, setAccepted] = useState(hasAcceptedTerms);
  const [showTerms, setShowTerms] = useState(false);
  // Signed-in state drives the corner button's label ("Login" vs 👤). It is only ever
  // set from a verified server response -- /auth/verify on sign-in, or /auth/profile when
  // an existing token is restored below -- so the 👤 always means a real session.
  const [loggedIn, setLoggedIn] = useState(false);
  // The two tabs: 'practice' (read one card well -- everything built so far) and
  // 'tournament' (read every card; see Tournament.js). The info and sign-in buttons
  // and the terms sit outside the tabs.
  const [tab, setTab] = useState(() => (readParam('tab') === 'tournament' ? 'tournament' : 'practice'));
  // The URL follows the tab: Practice keeps only its variant, Tournament its own place
  // (Tournament.js writes id, page, game and day).
  useEffect(() => {
    if (tab === 'practice') {
      writeParams({ tab, variant, id: null, page: null, game: null, day: null });
    } else {
      writeParams({ tab, variant: null });
    }
  }, [tab, variant]);
  // Whether a read is in flight: drives the spinner. One request covers both readers
  // (the server asks Grok itself when Balut Eye can't read the card).
  const [reader, setReader] = useState(null);
  const [member, setMember] = useState(null);       // {ubn, firstName, lastName, email}
  const [settings, setSettings] = useState(storedSettings);  // this device's settings
  const updateSetting = (key, value) => {
    setSettings((prev) => {
      const next = { ...prev, [key]: value };
      storeSettings(next);
      return next;
    });
  };
  // The sign-in dialog: 'email' asks for the address, 'code' for the six digits it
  // was mailed, 'account' is what a signed-in member sees instead.
  const [showLogin, setShowLogin] = useState(false);
  const [loginStep, setLoginStep] = useState('email');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginCode, setLoginCode] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState(null);
  const [loginNotice, setLoginNotice] = useState(null);

  // Open the sign-in dialog -- or the account panel, if there's already a session.
  const openLogin = () => {
    setLoginError(null);
    setLoginNotice(null);
    setLoginStep(loggedIn ? 'account' : 'email');
    setShowLogin(true);
  };

  // Step 1: ask the server to mail a code. It answers the same way whether or not the
  // address is a member (so the endpoint can't be used to test who is in the IBF), so
  // this always advances to the code step -- a non-member simply never gets a mail.
  const requestCode = async () => {
    const address = loginEmail.trim();
    if (!address) {
      setLoginError('Enter your email address.');
      return;
    }
    setLoginBusy(true);
    setLoginError(null);
    setLoginNotice(null);
    try {
      const form = new FormData();
      form.append('email', address);
      const res = await fetch(REQUEST_CODE_URL, { method: 'POST', body: form });
      if (!res.ok) {
        setLoginError(await errorMessage(
          res, 'Could not send a code. Please try again.'));
        return;
      }
      const data = await res.json();
      setLoginNotice(data.message || 'Check your email for a six-digit code.');
      setLoginCode('');
      setLoginStep('code');
    } catch (error) {
      console.error('Request-code error:', error);
      setLoginError('Could not reach the server. Please try again.');
    } finally {
      setLoginBusy(false);
    }
  };

  // Step 2: exchange the code for a session. This is the ONLY place a session is
  // created; `loggedIn` is set from the server's response and never from the click.
  const submitCode = async () => {
    setLoginBusy(true);
    setLoginError(null);
    try {
      const form = new FormData();
      form.append('email', loginEmail.trim());
      form.append('code', loginCode.trim());
      const res = await fetch(VERIFY_CODE_URL, { method: 'POST', body: form });
      if (!res.ok) {
        setLoginError(await errorMessage(
          res, 'That code is not valid. Request a new one and try again.'));
        return;
      }
      const data = await res.json();
      storeSession(data.token);
      setMember(data.member);
      setLoggedIn(true);
      setShowLogin(false);
      setLoginCode('');
      setLoginEmail('');
    } catch (error) {
      console.error('Verify-code error:', error);
      setLoginError('Could not reach the server. Please try again.');
    } finally {
      setLoginBusy(false);
    }
  };

  // Local only: the server's tokens are stateless and can't be revoked one at a time
  // (see abi-server/auth.py), so signing out drops this browser's copy. The token
  // stays technically valid until it expires, which is why it is deleted rather than
  // merely forgotten in memory.
  const signOut = () => {
    storeSession(null);
    setLoggedIn(false);
    setMember(null);
    setShowLogin(false);
  };

  // A /practice call was refused for the session (see sessionRefused): drop the token,
  // so the page shows "Sign in to read scorecards" again instead of looking signed in
  // while every request fails. Setters are stable, so this never changes.
  const sessionExpired = useCallback(() => {
    storeSession(null);
    setLoggedIn(false);
    setMember(null);
  }, []);

  // Restore a session on load, if this browser has a token. /auth/profile both validates
  // it and returns the member, so a token that expired, was signed with a rotated
  // secret, or belongs to someone since removed from the whitelist is dropped here
  // rather than failing on some later request.
  useEffect(() => {
    const token = storedSession();
    if (!token) return undefined;
    let cancelled = false;
    fetch(PROFILE_URL, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
      .then((res) => {
        if (res.ok) return res.json();
        if (res.status === 401 || res.status === 403) storeSession(null);
        return null;
      })
      .then((data) => {
        if (!cancelled && data && data.member) {
          setMember(data.member);
          setLoggedIn(true);
        }
      })
      // Server down or offline: stay signed out but KEEP the token, so a transient
      // outage doesn't silently sign everyone out.
      .catch((e) => console.error('Session restore failed:', e));
    return () => { cancelled = true; };
  }, []);

  const acceptTerms = (value) => {
    setAccepted(value);
    storeTermsAcceptance(value);
  };

  // Background "glitch": the default background.jpg lives in CSS; once a minute we
  // briefly override it with one of the BG_VARIANTS (picked at random) for 500ms,
  // then revert -- a subtle flicker effect.
  const [bgVariant, setBgVariant] = useState(null);
  const [glitchTick, setGlitchTick] = useState(0);  // bump to replay the decline-dialog glitch

  useEffect(() => {
    // Don't flicker for users who prefer reduced motion.
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    // Preload every variant so the brief swap is instant (no flash while loading).
    BG_VARIANTS.forEach((src) => { const img = new Image(); img.src = src; });

    let revert;
    const interval = setInterval(() => {
      const pick = BG_VARIANTS[Math.floor(Math.random() * BG_VARIANTS.length)];
      setBgVariant(pick);                                 // flick to a variant
      revert = setTimeout(() => setBgVariant(null), 500);  // ...then back
    }, 60000);

    return () => { clearInterval(interval); clearTimeout(revert); };
  }, []);

  // Replay the decline-dialog glitch at a jittered interval (10s +/- 30%, i.e. 7-13s)
  // while that dialog is up. Bumping glitchTick remounts the overlay so its one-shot
  // CSS animation runs again.
  useEffect(() => {
    if (!(showResult && feedbackMode === 'down')) return undefined;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    let id;
    const schedule = () => {
      const ms = 10000 * (1 + (Math.random() * 2 - 1) * 0.3); // 7000-13000 ms
      id = setTimeout(() => { setGlitchTick((t) => t + 1); schedule(); }, ms);
    };
    schedule();
    return () => clearTimeout(id);
  }, [showResult, feedbackMode]);

  // Re-check the correction grid against the server on every edit (debounced) so the
  // highlights in the decline panel update live as the user fixes cells. Only the
  // `edit*` sets move; the read dialog keeps showing its own read's issues. The first
  // run (initial seed from /read) is skipped -- those issues already came from /read.
  // The read's id lets the server keep flagging the Score/Points cells that were blank
  // on the card, as the Tournament editor's re-check does.
  // A double card's sheets are checked one by one (`sheet` a|b), each against its own
  // read; the results box follows the `result` each check returns.
  useEffect(() => {
    if (!editGrids) return undefined;
    if (!editSeededRef.current) { editSeededRef.current = true; return undefined; }
    const double = editGrids.length > 1;
    const timer = setTimeout(() => {
      Promise.all(editGrids.map((g, i) => {
        const form = new FormData();
        form.append('grid', JSON.stringify(g));
        if (resultId) form.append('id', resultId);
        if (double) form.append('sheet', 'ab'[i]);
        return fetch(VERIFY_URL, { method: 'POST', body: form, headers: authHeaders() })
          .then((res) => {
            if (sessionRefused(res)) sessionExpired();
            return res.ok ? res.json() : null;
          });
      }))
        .then((all) => {
          if (all.every(Boolean)) {
            setEditWarningCells(all.map((d) => d.warning_cells || []));
            setEditErrorCells(all.map((d) => d.error_cells || []));
            setEditResults(all.map((d) => d.result || null));
          }
        })
        .catch((e) => console.error('Verify error:', e));
    }, 300);
    return () => clearTimeout(timer);
  }, [editGrids, resultId, sessionExpired]);

  // Re-orient the photo to match what the server read. `rotation` (deg CW) is
  // relative to the browser's EXIF-oriented rendering, so we load the photo the
  // normal way (an <img>, which the browser EXIF-orients) and rotate that on a
  // canvas -- no EXIF wrangling, and 90/270 gets correct dimensions.
  useEffect(() => {
    if (!image) { setPreviewSrc(null); return undefined; }
    let cancelled = false;
    const rot = ((rotation % 360) + 360) % 360;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      try {
        const swap = rot === 90 || rot === 270;
        const canvas = document.createElement('canvas');
        canvas.width = swap ? img.naturalHeight : img.naturalWidth;
        canvas.height = swap ? img.naturalWidth : img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((rot * Math.PI) / 180);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        setPreviewSrc(canvas.toDataURL('image/jpeg', 0.9));
      } catch (e) {
        console.error('Preview re-orient failed:', e);
        setPreviewSrc(image);  // fall back to the browser's own rendering
      }
    };
    img.onerror = () => { if (!cancelled) setPreviewSrc(image); };
    img.src = image;
    return () => { cancelled = true; };
  }, [image, rotation]);

  const handleImageUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        setImage(e.target.result);
      };
      reader.readAsDataURL(file);
      setGrids(null);
      setStatus(null);
    }
  };

  // Apply a successful read (from either reader) to all the view state.
  const applyRead = (data) => {
    const sheets = data.sheets;   // one entry per sheet
    setGrids(sheets.map((sh) => sh.grid));
    setEditables(sheets.map((sh) => sh.editable));
    setResults(sheets.map((sh) => sh.result || null));
    setEditResults(sheets.map((sh) => sh.result || null));
    setReadWarningCells(sheets.map((sh) => sh.warning_cells || []));
    setReadErrorCells(sheets.map((sh) => sh.error_cells || []));
    setEditWarningCells(sheets.map((sh) => sh.warning_cells || []));
    setEditErrorCells(sheets.map((sh) => sh.error_cells || []));
    // The fallback has no geometry stage, so it reports no rotation -- the preview
    // then stays as the browser drew it, which is the best we can do.
    setRotation(data.rotation || 0);
    editSeededRef.current = false;
    setEditGrids(sheets.map((sh) => sh.grid.map((row) => row.map((v) => (v === '' || v == null ? '' : String(v))))));
    setResultId(data.id);
    setFeedbackMode('none');
    setSubmitState('idle');
    setFlowState('opened');
    setShowResult(true);
  };

  // The server's error detail, whatever shape it arrived in.
  const errorText = async (response) => {
    let detail = null;
    try {
      detail = (await response.json()).detail;
    } catch (e) {
      /* non-JSON error body */
    }
    return typeof detail === 'string'
      ? detail
      : detail && typeof detail === 'object'
      ? detail.message || JSON.stringify(detail)
      : `The sheet could not be read (status ${response.status}).`;
  };

  const handleSubmit = async () => {
    if (!image) return;

    setLoading(true);
    setReader('abi');
    setStatus(null);
    setGrids(null);

    // The ORIGINAL bytes go up, in whatever format the file picker handed us -- the
    // canvas re-encode above only feeds the preview. The server reads anything Pillow
    // decodes (JPEG, PNG, WebP, TIFF, ...), and the blob keeps its own type. HEIC is
    // the exception the server rejects, but iOS converts those to JPEG at the picker,
    // so phone photos arrive readable.
    //
    // Two steps since 2026-12-07, as the Tournament tab uploads: /upload gives the
    // read an id and a URL, the photo goes straight to storage (S3 in prod) with a
    // PUT, and /read then reads it by id. No photo passes through the API.
    const blob = dataURLtoBlob(image);

    try {
      const uploadForm = new FormData();
      uploadForm.append('content_type', blob.type || 'image/jpeg');
      let response = await fetch(UPLOAD_URL, {
        method: 'POST',
        body: uploadForm,
        headers: authHeaders(),
      });
      if (response.ok) {
        const { id, upload } = await response.json();
        const put = await fetch(upload.url, { method: upload.method, headers: upload.headers, body: blob });
        if (!put.ok) {
          setStatus(`The photo upload failed (status ${put.status}). Please try again.`);
          return;
        }
        // Practice is for signed-in members (the button below asks for a sign-in
        // first), and the member's settings ride along with every read.
        const formData = new FormData();
        formData.append('id', id);
        formData.append('settings', JSON.stringify(settings));
        formData.append('variant', variant);
        response = await fetch(READ_URL, {
          method: 'POST',
          body: formData,
          headers: authHeaders(),
        });
      }

      if (sessionRefused(response)) {
        sessionExpired();
        // A 403 says why in its detail ("no longer on the member list").
        setStatus(response.status === 401
          ? 'Your sign-in has expired. Please sign in again.'
          : await errorText(response));
        return;
      }
      if (!response.ok) {
        // Show the server's error detail verbatim -- the backend scrubs it, so we
        // don't inspect the error type here. That covers every case abi-server
        // explains, including the 429 when /read has been called too often (its
        // `{message, retry_after}` already says how long to wait in words). The
        // server has already asked Grok wherever Grok could help, so an error here
        // is final.
        setStatus(await errorText(response));
        return;
      }

      // Both views start from the read's own issues; only the edit copy then tracks
      // /verify. The editable copy is seeded here so the (always-mounted) edit panel
      // has data; the seed matches the read, so it isn't re-verified.
      applyRead(await response.json());
    } catch (error) {
      console.error('Error:', error);
      setStatus('The sheet could not be read at this time.');
    } finally {
      setReader(null);
      setLoading(false);
    }
  };

  const closeResult = () => setShowResult(false);

  // Record the thumbs verdict on the server (fire-and-forget); the pan happens regardless.
  const sendVerdict = (url) => {
    if (!resultId) return;
    const form = new FormData();
    form.append('id', resultId);
    fetch(url, { method: 'POST', body: form, headers: authHeaders() })
      .then((res) => { if (sessionRefused(res)) sessionExpired(); })
      .catch((e) => console.error('Verdict error:', e));
  };

  const thumbsUp = () => {
    if (hasErrors) return;   // errors block accept; the button is disabled too
    sendVerdict(ACCEPT_URL);
    setFlowState('submitted');  // one-way latch
    setFeedbackMode('up');   // pan right to the accept dialog
  };

  const thumbsDown = () => {
    sendVerdict(DECLINE_URL);
    setFeedbackMode('down'); // pan left
  };

  const updateCell = (i, r, c, value) => {
    // In a strike column (game + Jackpot) a standalone 0 isn't a legal value -- a
    // strike is entered via the x-bubble. Ignore it so the numpad can't produce a
    // bogus 0. (Digits, "x", and numbers containing 0 like 10/20 pass through.)
    if (STRIKE_COLS.has(c) && /^0+$/.test(value.trim())) return;
    setEditGrids((prev) => prev.map((g, gi) => (gi !== i ? g
      : g.map((row, ri) => (ri === r ? row.map((v, ci) => (ci === c ? value : v)) : row)))));
  };

  // .ibf = "International Balut Format" -- the plain-text scorecard export (see download.js).
  // A double card is ONE file: both sheets and the results box, stacked.
  const exportRows = () => (grids.length > 1 ? doubleCardRows(grids, results || []) : grids[0]);
  const downloadScorecardIBF = () => downloadIBF(exportRows(), 'scorecard');
  const downloadScorecardXLSX = () => downloadXLSX(exportRows(), 'scorecard', 'Scorecard');

  const submitCorrection = async () => {
    setSubmitState('saving');
    try {
      // Normalize the edit grid to canonical form (numeric strings -> numbers; "x"
      // strikes and labels stay as-is) for both storage and display, so feedback/
      // training and the accept dialog match the read dialog's representation.
      // The whole card in one request: a double card's Sheet A and Sheet B together
      // (one 11-feedback.csv, Sheet B's rows under Sheet A's).
      const canonical = editGrids.map((g) => g.map((row) => row.map(toGridValue)));
      const form = new FormData();
      form.append('id', resultId);
      form.append('sheets', JSON.stringify(canonical));
      const res = await fetch(SUBMIT_URL, { method: 'POST', body: form, headers: authHeaders() });
      if (sessionRefused(res)) sessionExpired();
      if (!res.ok) throw new Error(`Server responded ${res.status}`);
      // Promote the corrected grids so the accept dialog renders and exports the
      // player's corrections, not the original read -- and with them the edit grids'
      // issues and results, which are now the ones the displayed card actually has.
      setGrids(canonical);
      setResults(editResults);
      setReadWarningCells(editWarningCells);
      setReadErrorCells(editErrorCells);
      setSubmitState('done');
      setFlowState('submitted');  // one-way latch
      setFeedbackMode('up');      // pan to the accept dialog
    } catch (err) {
      console.error('Submit error:', err);
      setSubmitState('error');
    }
  };

  function dataURLtoBlob(dataurl) {
    const arr = dataurl.split(',');
    const mime = arr[0].match(/:(.*?);/)[1];
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) {
      u8arr[n] = bstr.charCodeAt(n);
    }
    return new Blob([u8arr], { type: mime });
  }

  // Cells a consistency check flags, as Sets of "r,c" keys for quick lookup. The
  // read/accept dialogs highlight (and gate on) the issues of the grid they render;
  // the decline dialog highlights (and gates on) the issues of the grid being edited.
  const cellSet = (cells) => new Set((cells || []).map(([r, c]) => `${r},${c}`));
  const warnedSets = readWarningCells.map(cellSet);       // per sheet
  const erroredSets = readErrorCells.map(cellSet);
  const editWarnedSets = editWarningCells.map(cellSet);
  const editErroredSets = editErrorCells.map(cellSet);
  const any = (perSheet) => perSheet.some((cells) => cells.length > 0);
  const hasWarnings = any(readWarningCells);
  const hasErrors = any(readErrorCells);            // blocks accept (thumbs-up)
  const editHasErrors = any(editErrorCells);        // blocks submit
  const isDouble = (grids || []).length > 1;
  // A double card's sheets, each under its name; a single card's one grid as before.
  const sheetCaption = (i) => (isDouble ? <h3 className="sheet-caption">Sheet {'AB'[i]}</h3> : null);
  const readTables = (grids || []).map((g, i) => (
    <div className="result-table-wrap" key={i}>
      {sheetCaption(i)}
      <ResultTable grid={g} warned={warnedSets[i]} errored={erroredSets[i]} />
    </div>
  ));

  // Photo preview shown inside every result dialog, above the rendered table.
  // previewSrc is the photo re-oriented (upright) to match the recognized grid.
  const imagePreview = previewSrc && (
    <div className="result-preview">
      <img src={previewSrc} alt="Your uploaded scorecard" />
    </div>
  );

  return (
    <div className="App">
      <div
        className={`app-body${tab === 'tournament' ? ' tournament-mode' : ''}`}
        style={bgVariant ? { backgroundImage: `url(${bgVariant})` } : undefined}
      >
        {reader && <ReaderSpinner />}
        <LoginButton loggedIn={loggedIn} onClick={openLogin} />
        <InfoButton>
          <p><strong>Balut Eye</strong> reads the handwritten numbers off a photo of a Balut scorecard.</p>
          <p>Accept the terms, choose <strong>Single</strong> or <strong>Double scorecard</strong>,
            upload a flat, well-lit photo where the card fills the frame, then press
            <strong> Read Scorecard</strong>.</p>
          <p>A double scorecard holds two sheets, A and B. Both are read, checked and corrected
            like a single card, and the results box under them adds them up for you.</p>
          <p>Practice is for signed-in members. If <strong>Balut Eye</strong> can't read the
            card (it can't line it up, or it finds a game cell empty), <strong>Grok</strong> reads
            the photo directly. That sends the picture — including the name header — to xAI.</p>
          <p>For the best read: <strong>fill the frame with the card, on a surface that contrasts
            with the scorecard</strong>, nothing else in shot, and hold the phone square-on above it
            rather than at an angle.</p>
          <p>The card must be <strong>completely filled in</strong> — every game and Jackpot cell
            needs a number or a strike. A cell left empty shows <strong style={{ color: '#ff4d4d' }}>red</strong>,
            and you fill it in before accepting. In a game or Jackpot cell, a crossed-out mark
            (<code>/</code> <code>-</code> <code>\</code> <code>x</code> <code>X</code>) is a strike,
            shown as <code>x</code>. In the Score and Points columns a strike is read as 0 and an
            empty cell takes the computed value; your settings can refuse either.</p>
        </InfoButton>
        <h1>Balut Eye</h1>
        <div className="main-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'practice'}
                  className={tab === 'practice' ? 'on' : ''} onClick={() => setTab('practice')}>
            Practice
          </button>
          <button type="button" role="tab" aria-selected={tab === 'tournament'}
                  className={tab === 'tournament' ? 'on' : ''} onClick={() => setTab('tournament')}>
            Tournament
          </button>
        </div>
        {tab === 'practice' && (
        <p className="tagline">Take a photo of a Balut scorecard.</p>
        )}

        <div className="terms-acceptance">
          <input
            type="checkbox"
            id="accept-terms"
            checked={accepted}
            onChange={(e) => acceptTerms(e.target.checked)}
          />
          <span className="terms-text">
            <label htmlFor="accept-terms">I accept the</label>{' '}
            <button
              type="button"
              className="terms-link"
              onClick={() => setShowTerms(true)}
            >
              terms and conditions
            </button>
          </span>
        </div>

        {tab === 'tournament' && (
          <Tournament token={loggedIn ? storedSession() : null} onSignIn={openLogin} />
        )}

        {tab === 'practice' && (
        <>
        {loggedIn ? (
          <>
          <div className="variant-choice" role="radiogroup" aria-label="Scorecard variant">
            {['single', 'double'].map((v) => (
              <label key={v} className={variant === v ? 'on' : ''}>
                <input type="radio" name="variant" value={v} checked={variant === v}
                       onChange={() => chooseVariant(v)} disabled={loading} />
                {v === 'single' ? 'Single scorecard' : 'Double scorecard'}
              </label>
            ))}
          </div>
          <div className="controls-container">
            <CameraButton onChange={handleImageUpload} />
            <button onClick={handleSubmit} disabled={!image || loading || !accepted}>
              {loading ? 'Reading…' : 'Read scorecard'}
            </button>
          </div>
          </>
        ) : (
          <div className="controls-container">
            <button type="button" onClick={openLogin}>Sign in to read scorecards</button>
          </div>
        )}

        {status !== null && (
          <div className="result-bubble-container">
            <div className="result-bubble">
              <p className="result-bubble-text">{status}</p>
            </div>
          </div>
        )}

        </>
        )}

        <div className="copyright">© {new Date().getFullYear()} S.K.J. All rights reserved. v1.0</div>
      </div>

      {showResult && grids && (
        <div className="result-overlay" onClick={closeResult}>
          <div
            className="result-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="result-viewport">
              <div
                className="result-track"
                style={{
                  transform: `translateX(${{ down: '0%', none: '-100%', up: '-200%' }[feedbackMode]})`,
                }}
              >
                {/* Decline dialog -- correct the scorecard (left panel, reached by thumbs-down / pan left) */}
                <section className="result-panel">
                  <InfoButton>
                    <p>Fix any cells Balut Eye read wrong, then <strong>Submit</strong>. Only the
                      handwritten cells are editable; selecting one clears it, so just type the
                      correct value. On a phone they bring up a number keypad.
                      In a game or Jackpot cell, tap the <code>x</code> bubble above the box to mark a
                      <strong> strike</strong> (a <code>0</code> isn&rsquo;t allowed there). The Score
                      column takes a real <code>0</code>; the Points column brings up the full keyboard
                      (for negatives).</p>
                    <p>The card must be <strong>completely filled in</strong> — every editable cell
                      needs a value (a number or an <code>x</code> strike).</p>
                    <p>Enter exactly what is <strong>written on the scorecard</strong>, even if it
                      doesn&rsquo;t make sense — wrong arithmetic, an impossible score, a miscounted
                      total. Don&rsquo;t correct the player&rsquo;s mistakes; record the paper as-is.</p>
                    <p>A <strong style={{ color: '#ffd633' }}>yellow</strong> outline is a warning
                      (a score or total that doesn&rsquo;t match the numbers); a
                      <strong style={{ color: '#ff4d4d' }}> red</strong> outline is an error (the
                      points don&rsquo;t add up, or a cell is left empty). The highlights update as
                      you type — the <strong>Submit</strong>{' '}
                      button stays disabled while any red remains, but yellow won&rsquo;t block you.</p>
                    <p>Your corrections are saved as ground truth to help improve the recognition.</p>
                  </InfoButton>
                  <h2>Bad read</h2>
                  <div className="result-scroll">
                    {imagePreview}
                    {editGrids && editGrids.map((g, i) => (
                      <div className="result-table-wrap" key={i}>
                        {sheetCaption(i)}
                        <EditableTable
                          editGrid={g}
                          editable={editables?.[i]}
                          onCell={(r, c, v) => updateCell(i, r, c, v)}
                          warned={editWarnedSets[i]}
                          errored={editErroredSets[i]}
                          // Each sheet's inputs are keyed "i:r,c", so only one strike
                          // bubble shows at a time across both sheets.
                          focusedCell={focusedCell?.startsWith(`${i}:`) ? focusedCell.slice(2) : null}
                          onFocusCell={(f) => setFocusedCell((prev) => {
                            const mine = prev?.startsWith(`${i}:`) ? prev.slice(2) : null;
                            const next = typeof f === 'function' ? f(mine) : f;
                            if (next) return `${i}:${next}`;
                            return mine ? null : prev;
                          })}
                        />
                      </div>
                    ))}
                    {isDouble && <ResultsBox results={editResults} />}
                  </div>
                  {submitState === 'done' ? (
                    <>
                      <p className="result-thanks">Thanks! Your corrections were submitted.</p>
                      <div className="result-actions">
                        <button type="button" className="result-secondary" onClick={closeResult}>
                          Close
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="result-prompt">
                        {editHasErrors
                          ? 'Fix the cells outlined in red — their points don’t add up — then submit.'
                          : 'Fix any wrong numbers, then submit to help improve recognition.'}
                      </p>
                      <div className="result-actions">
                        <button type="button" className="result-secondary" onClick={() => setFeedbackMode('none')}>
                          Back
                        </button>
                        <button type="button" className="result-secondary" onClick={closeResult}>
                          Close
                        </button>
                        <button
                          type="button"
                          onClick={submitCorrection}
                          disabled={submitState === 'saving' || editHasErrors}
                        >
                          {submitState === 'saving' ? 'Submitting…' : 'Submit'}
                        </button>
                      </div>
                      {submitState === 'error' && (
                        <p className="result-error">Could not submit. Please try again.</p>
                      )}
                    </>
                  )}
                </section>

                {/* Read dialog -- the read result (center panel) */}
                <section className="result-panel">
                  <InfoButton>
                    <p>This is what Balut Eye read from your photo. Strikes show as <code>x</code>.</p>
                    <p>A <strong style={{ color: '#ffd633' }}>yellow</strong> cell is a warning —
                      a score or total that doesn&rsquo;t match what the numbers add up to, or a
                      Score/Points cell left empty on the card and filled in with the computed
                      value. It&rsquo;s just a heads-up; you can still accept.</p>
                    <p>A <strong style={{ color: '#ff4d4d' }}>red</strong> cell is an error — the
                      points don&rsquo;t add up, or a game or Jackpot cell is empty. 👍 is disabled until you fix it, so press 👎 to
                      correct the sheet.</p>
                    <p>Press 👍 if it looks right, or 👎 to fix any wrong numbers.</p>
                  </InfoButton>
                  <h2>{isDouble ? 'Double scorecard' : 'Scorecard'}</h2>
                  <div className="result-scroll">
                    {imagePreview}
                    {readTables}
                    {isDouble && <ResultsBox results={results} />}
                  </div>
                  <p className="result-prompt">
                    {hasErrors
                      ? 'The cells outlined in red don’t add up — press 👎 to fix them before accepting.'
                      : 'Does this look right?'}
                  </p>
                  <div className="result-actions">
                    <button type="button" className="result-secondary" onClick={closeResult}>
                      Close
                    </button>
                    <button
                      type="button"
                      className="thumb"
                      onClick={thumbsUp}
                      disabled={hasErrors}
                      aria-label="Good read"
                      title={hasErrors ? 'Fix the cells outlined in red first' : 'Good read'}
                    >
                      👍
                    </button>
                    <button
                      type="button"
                      className="thumb"
                      onClick={thumbsDown}
                      aria-label="Bad read"
                      title="Bad read"
                    >
                      👎
                    </button>
                  </div>
                </section>

                {/* Accept dialog -- accepted; download (right panel, reached by thumbs-up / pan right) */}
                <section className="result-panel">
                  <InfoButton>
                    <p>Your scorecard is ready — as read, or with your corrections applied.
                      Download it as an <strong>IBF</strong> (plain text) or an
                      <strong> Excel</strong> (.xlsx) file.</p>
                    <p>A <strong style={{ color: '#ffd633' }}>yellow</strong> cell is a warning — a
                      score or total that doesn&rsquo;t match what the numbers add up to, or one
                      left empty on the card and filled in with the computed value. It
                      didn&rsquo;t block accepting, but double-check it before you rely on the export.</p>
                  </InfoButton>
                  <h2>Scorecard ready</h2>
                  <div className="result-scroll">
                    {imagePreview}
                    {(grids || []).map((g, i) => (
                      <div className="result-table-wrap checked" key={i}>
                        {sheetCaption(i)}
                        <div className="scorecard-stamp">
                          <ResultTable grid={g} warned={warnedSets[i]} errored={erroredSets[i]} />
                          {!hasWarnings && !hasErrors && (
                            <span className="scorecard-check" aria-hidden="true">✓</span>
                          )}
                        </div>
                      </div>
                    ))}
                    {isDouble && <ResultsBox results={results} />}
                  </div>
                  <div className="result-actions">
                    <button
                      type="button"
                      className="result-secondary"
                      onClick={() => setFeedbackMode('none')}
                      disabled={flowState === 'submitted'}
                    >
                      Back
                    </button>
                    <button type="button" className="result-secondary" onClick={closeResult}>
                      Close
                    </button>
                    <button type="button" onClick={downloadScorecardIBF}>.ibf</button>
                    <button type="button" onClick={downloadScorecardXLSX}>.xlsx</button>
                  </div>
                </section>
              </div>
            </div>
          </div>
          {/* Whole-screen green "glitch" -- shown while the decline dialog is up.
              position:fixed covers the viewport; pointer-events:none lets every
              click through, so the modal's grid/buttons stay fully interactive. */}
          {feedbackMode === 'down' && (
            <div className="glitch-overlay" key={glitchTick} aria-hidden="true">
              {GLITCH_BARS.map((b, i) => (
                <span
                  key={i}
                  className={`glitch-bar glitch-bar-${b.v}`}
                  style={{ top: `${b.top}%`, left: `${b.left}%`, width: `${b.w}%`,
                           height: `${b.h}px`, background: b.c }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sign-in dialog. Reuses the terms modal's shell so it matches the rest of the
          site; only the fields inside are new. */}
      {showLogin && (
        <div className="terms-overlay" onClick={() => setShowLogin(false)}>
          <div
            className="terms-modal login-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="login-title"
            onClick={(e) => e.stopPropagation()}
          >
            {loginStep === 'account' ? (
              <>
                <h2 id="login-title">Signed in</h2>
                <div className="login-body">
                  <p className="login-who">
                    {member ? `${member.firstName} ${member.lastName}`.trim() : ''}
                  </p>
                  {member?.email && <p className="login-sub">{member.email}</p>}
                  <h3 className="settings-title">Settings</h3>
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={settings.allow_score_points_strikes}
                      onChange={(e) => updateSetting('allow_score_points_strikes', e.target.checked)}
                    />
                    <span>Allow strikes in Score/Points columns</span>
                  </label>
                  <p className="settings-help">
                    {settings.allow_score_points_strikes
                      ? 'A strike in the Score or Points column is read as 0.'
                      : 'A card with a strike in the Score or Points column is refused -- write 0 there instead.'}
                  </p>
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={settings.allow_score_points_empty}
                      onChange={(e) => updateSetting('allow_score_points_empty', e.target.checked)}
                    />
                    <span>Allow empty cells in Score/Points columns</span>
                  </label>
                  <p className="settings-help">
                    {settings.allow_score_points_empty
                      ? 'An empty Score or Points cell is filled in with the computed value and marked yellow.'
                      : 'A card with an empty Score or Points cell is refused -- fill it in instead.'}
                  </p>
                  <label className="settings-toggle">
                    <input
                      type="checkbox"
                      checked={settings.fixed_orientation}
                      onChange={(e) => updateSetting('fixed_orientation', e.target.checked)}
                    />
                    <span>Fixed photo orientation</span>
                  </label>
                  <p className="settings-help">
                    {settings.fixed_orientation
                      ? 'You photograph single scorecards in landscape and double scorecards in portrait, so the orientation check is skipped and reads are about 3 seconds faster. Turn this off for portrait single cards photographed sideways.'
                      : 'Every photo is checked for which way up it is.'}
                  </p>
                  <p className="settings-help">Settings are saved on this device.</p>
                </div>
                <div className="terms-actions">
                  <button type="button" className="terms-secondary"
                          onClick={() => setShowLogin(false)}>
                    Close
                  </button>
                  <button type="button" onClick={signOut}>Sign out</button>
                </div>
              </>
            ) : loginStep === 'email' ? (
              <>
                <h2 id="login-title">Sign in</h2>
                <div className="login-body">
                  <p>Enter the email address on your IBF membership and we&rsquo;ll
                    send you a six-digit code.</p>
                  <input
                    className="login-input"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') requestCode(); }}
                    aria-label="Email address"
                    autoFocus
                  />
                  {loginError && <p className="login-error">{loginError}</p>}
                </div>
                <div className="terms-actions">
                  <button type="button" className="terms-secondary"
                          onClick={() => setShowLogin(false)}>
                    Cancel
                  </button>
                  <button type="button" onClick={requestCode} disabled={loginBusy}>
                    {loginBusy ? 'Sending…' : 'Send code'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2 id="login-title">Enter your code</h2>
                <div className="login-body">
                  {loginNotice && <p className="login-notice">{loginNotice}</p>}
                  <input
                    className="login-input login-code"
                    type="text"
                    inputMode="numeric"
                    // Lets a phone offer the code straight from the mail notification.
                    autoComplete="one-time-code"
                    placeholder="000000"
                    maxLength={6}
                    value={loginCode}
                    // Digits only: the field is six digits, and stripping anything
                    // else keeps a pasted "code: 123456" from arriving as junk.
                    onChange={(e) => setLoginCode(e.target.value.replace(/\D/g, ''))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && loginCode.length === 6) submitCode();
                    }}
                    aria-label="Six-digit code"
                    autoFocus
                  />
                  {loginError && <p className="login-error">{loginError}</p>}
                </div>
                <div className="terms-actions">
                  <button type="button" className="terms-secondary"
                          onClick={() => { setLoginStep('email'); setLoginError(null); }}>
                    Back
                  </button>
                  <button type="button" onClick={submitCode}
                          disabled={loginBusy || loginCode.length !== 6}>
                    {loginBusy ? 'Checking…' : 'Sign in'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {showTerms && (
        <div className="terms-overlay" onClick={() => setShowTerms(false)}>
          <div
            className="terms-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="terms-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="terms-title">Terms and Conditions</h2>
            <div className="terms-body">
              <p>Last updated {new Date().getFullYear()}. Please read these terms
                carefully before using Balut Eye (the &ldquo;Service&rdquo;). By
                checking the acceptance box you agree to be bound by them.</p>

              <h3>1. The Service</h3>
              <p>Balut Eye reads handwritten numbers from a photograph of a Balut
                score sheet that you upload, and returns its best interpretation of
                the table. The Service is provided for convenience only and may be
                inaccurate; you are responsible for checking the results.</p>

              <h3>2. Uploaded images and ownership</h3>
              <p>When you submit an image it is sent to the Service&rsquo;s server
                for processing. <strong>By uploading an image you irrevocably give
                up any ownership of, and all rights to, that image, and assign them
                to the operator of the Service.</strong> You grant the operator a
                perpetual, worldwide, royalty-free licence to store, use, reproduce,
                modify, and process the image and its contents for any purpose,
                including improving the Service. You confirm that you own or
                otherwise have the right to upload each image and to transfer these
                rights, and you should not upload images containing sensitive
                personal information.</p>
              <p>If we can&rsquo;t read your card, the photo may be sent to xAI for a
                second attempt.</p>

              <h3>3. Acceptable use</h3>
              <p>You agree not to use the Service for any illegal or unlawful
                purpose, and not to upload any image or content that is illegal or
                that you do not have the legal right to upload. You are solely
                responsible for the content you upload and for ensuring it complies
                with all applicable laws. You further agree not to misuse the
                Service, including attempting to disrupt it, overload it, or
                reverse-engineer it.</p>

              <h3>4. No warranty</h3>
              <p>The Service is provided &ldquo;as is&rdquo; and &ldquo;as
                available&rdquo;, without warranties of any kind, whether express or
                implied, including fitness for a particular purpose and accuracy of
                results.</p>

              <h3>5. Limitation of liability</h3>
              <p>To the maximum extent permitted by law, the operator of the Service
                shall not be liable for any indirect, incidental, or consequential
                damages arising out of your use of, or inability to use, the
                Service.</p>

              <h3>6. Changes</h3>
              <p>These terms may be updated from time to time. Continued use of the
                Service after changes take effect constitutes acceptance of the
                revised terms.</p>

              <h3>7. Contact</h3>
              <p>Questions about these terms can be directed to the operator of the
                Service.</p>
            </div>
            <div className="terms-actions">
              <button
                type="button"
                className="terms-secondary"
                onClick={() => setShowTerms(false)}
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => { acceptTerms(true); setShowTerms(false); }}
              >
                Accept
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
