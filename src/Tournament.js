// The Tournament tab: organizers photograph every card at a tournament (Upload),
// finish the cards the worker couldn't (Review), and set up their branch's tournaments
// (Config); everyone signed in sees the per-day ranking (Standings). See abi-server/tournament.py for the routes; nothing
// here reads a card -- the photo goes straight to S3 and the worker reads it.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { isReload, readNumber, readParam, writeParams } from './urlState';
import { apiBase } from './config';
import { CameraButton, PhotosButton } from './PhotoButtons';
import { downloadIBF, downloadXLSX } from './download';

const T = `${apiBase}/tournament`;
const ROWS = [1, 2, 3, 4, 5, 6, 7];
const ROW_NAMES = ["4's", "5's", "6's", 'Straight', 'Full House', 'Choice', 'Balut'];
// Every sheet is held as the practice page holds a card: a 10x8 grid indexed [row][col]
// with the server's columns (scorecard.COL_NAMES = "ZABCDSJP"), so the [r, c] cells
// /verify flags match up directly. Each sheet's editor shows the whole sheet, as the
// practice page's does: the games, the written Score (S), the jackpots and the written
// Points (P), plus the totals rows. A double card has two, Sheet A and Sheet B.
const FULL_COLS = ['A', 'B', 'C', 'D', 'S', 'J', 'P'];
const COL_INDEX = { A: 1, B: 2, C: 3, D: 4, S: 5, J: 6, P: 7 };
const FULL_ROWS = [...ROWS, 8, 9];
const FULL_ROW_NAMES = [...ROW_NAMES, 'Total', 'Grand total'];
// Which cells of rows 8 and 9 hold anything (S8, P8 and P9); J7 has no jackpot.
const hasCell = (r, c) => (r <= 7 ? !(r === 7 && c === 'J')
  : r === 8 ? (c === 'S' || c === 'P') : c === 'P');
const STATUS_LABEL = {
  uploaded: 'in queue', reading: 'reading', read: 'read',
  review: 'needs review', failed: 'failed', rejected: 'rejected',
};

async function post(path, token, fields) {
  const form = new FormData();
  Object.entries(fields || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') form.append(k, v);
  });
  const res = await fetch(`${T}/${path}`, {
    method: 'POST', body: form, headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    let msg = `Request failed (${res.status}).`;
    try {
      const { detail } = await res.json();
      if (typeof detail === 'string') msg = detail;
    } catch (e) { /* not JSON */ }
    throw new Error(msg);
  }
  return res.json();
}

// The tournament and game picked on this visit, so they survive switching between
// Upload, Review and Standings. The URL keeps both (?id=…&game=…, see urlState.js),
// but the game comes back only when the browser reloads the page: a bookmark or a
// shared link starts with no game selected, so no card is uploaded to a game nobody
// chose that day.
const PAGES = ['upload', 'review', 'standings', 'config'];
let picked = { tid: readParam('id'), game: isReload() ? readNumber('game') : null };
if (!picked.game) writeParams({ game: null });

// points · score · baluts -- the ranking order, everywhere.
const triplet = (r) => (r ? `${r.points} · ${r.score} · ${r.baluts}` : '');

// The same, for tables: points first and strongest, since they decide the rank.
const Triplet = ({ r }) => (
  <span className="triplet">
    <b>{r.points}</b><span className="dot">·</span>{r.score}<span className="dot">·</span>{r.baluts}
  </span>
);

function Tournament({ token, onSignIn }) {
  const [list, setList] = useState(null);
  const [organizer, setOrganizer] = useState(false);   // an organizer or the admin
  const [tid, setTid] = useState(picked.tid);
  const [urlPage] = useState(() => (PAGES.includes(readParam('page')) ? readParam('page') : null));
  const [page, setPage] = useState(urlPage || 'standings');
  const [needsReview, setNeedsReview] = useState(0);
  const [error, setError] = useState(null);

  const load = useCallback(() => post('list', token).then((body) => {
    setList(body.tournaments);
    setOrganizer(body.organizer);
    return body;
  }), [token]);

  useEffect(() => {
    if (!token) return;
    load().then((body) => {
      if (body.organizer && !urlPage) setPage('upload');
      // A tournament in the URL that this member can't see (deleted, or a stale link).
      if (!body.tournaments.some((t) => t.id === picked.tid)) {
        picked = { tid: null, game: null };
        setTid(null);
      }
    }).catch((e) => setError(e.message));
  }, [token, load, urlPage]);

  const tournament = useMemo(() => (list || []).find((t) => t.id === tid), [list, tid]);
  // Whether this member runs the picked tournament: the admin runs every one, an
  // organizer only their own branch's. Everyone else sees Standings only.
  const runs = !!(tournament && tournament.organizer);
  // Config needs no tournament picked; Upload and Review need one this member runs.
  const shown = (page === 'config' && organizer) || runs ? page : 'standings';

  // Once the list is in, the URL shows the tournament and the page actually shown.
  useEffect(() => {
    if (list) writeParams({ id: tid, page: tid || shown === 'config' ? shown : null });
  }, [list, tid, shown]);

  if (!token) {
    return (
      <div className="tour-panel">
        <p>The tournament pages are for signed-in members.</p>
        <button type="button" onClick={onSignIn}>Sign in</button>
      </div>
    );
  }
  if (error) return <div className="tour-panel"><p className="tour-error">{error}</p></div>;
  if (!list) return <div className="tour-panel"><p>Loading…</p></div>;
  if (!list.length && !organizer) return <div className="tour-panel"><p>No tournaments yet.</p></div>;

  return (
    <div className="tour-panel">
      <div className="tour-row">
        <select value={tid || ''} aria-label="Tournament"
                onChange={(e) => {
                  setTid(e.target.value);
                  picked = { tid: e.target.value, game: null };
                  writeParams({ game: null, day: null });
                }}>
          <option value="" disabled>Select a tournament</option>
          {list.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>
      {organizer && (
      <div className="tour-tabs" role="tablist">
        {runs && (
          <>
            <button type="button" className={`org${page === 'upload' ? ' on' : ''}`} title="Organizers only"
                    onClick={() => setPage('upload')}>Upload</button>
            <button type="button" className={`org${page === 'review' ? ' on' : ''}`} title="Organizers only"
                    onClick={() => setPage('review')}>
              Review{needsReview ? ` (${needsReview})` : ''}
            </button>
          </>
        )}
        <button type="button" className={shown === 'standings' ? 'on' : ''} onClick={() => setPage('standings')}>Standings</button>
        <button type="button" className={`org${page === 'config' ? ' on' : ''}`} title="Organizers only"
                onClick={() => setPage('config')}>Config</button>
      </div>
      )}
      {shown === 'config' && <Config token={token} onChanged={() => load().catch(() => {})} />}
      {tournament && shown === 'upload' && (
        <Upload key={tournament.id} token={token} tournament={tournament} onCounts={setNeedsReview} />
      )}
      {tournament && shown === 'review' && (
        <Review token={token} tournament={tournament} onCounts={setNeedsReview} />
      )}
      {tournament && shown === 'standings' && (
        <Standings key={tournament.id} token={token} tournament={tournament} organizer={runs} />
      )}
    </div>
  );
}

// --- Upload -------------------------------------------------------------------------

function Upload({ token, tournament, onCounts }) {
  const [game, setGame] = useState(picked.tid === tournament.id ? picked.game : null);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [counts, setCounts] = useState({});

  const refresh = useCallback(() => {
    if (game === null) return;
    post('cards', token, { tournament: tournament.id, game, status: 'none' })
      .then((b) => { setCounts(b.counts); onCounts(b.needs_review); })
      .catch(() => {});
  }, [token, tournament.id, game, onCounts]);

  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 5000);   // the progress line updates as cards are read
    return () => clearInterval(id);
  }, [refresh]);

  const pickGame = (n) => {
    setGame(n);
    picked = { tid: tournament.id, game: n };
  };
  useEffect(() => { writeParams({ game }); }, [game]);

  const upload = async () => {
    setBusy(true);
    setMessage(null);
    let done = 0;
    try {
      for (const file of files) {
        const type = file.type || 'image/jpeg';
        const { upload: target } = await post('upload', token,
          { tournament: tournament.id, game, content_type: type });
        const res = await fetch(target.url, { method: target.method, headers: target.headers, body: file });
        if (!res.ok) throw new Error(`The photo upload failed (${res.status}).`);
        done += 1;
        setMessage(`Uploaded ${done} of ${files.length}.`);
      }
      setFiles([]);
      setMessage(`Uploaded ${done} card${done === 1 ? '' : 's'}.`);
      refresh();
    } catch (e) {
      setMessage(`${e.message} ${done} of ${files.length} uploaded.`);
    } finally {
      setBusy(false);
    }
  };

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <div className="tour-page">
      <div className="tour-help">
        <p>Collect a round at a time: pick the <strong>game</strong> the cards were played in,
          then photograph every card from that game. The game you pick is the card&rsquo;s game,
          and it stays selected until you change it or leave the page.</p>
        <p><strong>Camera</strong> takes one photo with the phone&rsquo;s camera.
          <strong> Photos</strong> picks one or more photos you took earlier.
          <strong> Upload Scorecard(s)</strong> sends them; it returns as soon as each photo is
          stored, so you can carry on with the next card straight away.</p>
        <p>Each card is then read in the background. The line below counts this game&rsquo;s
          cards as they are read; any that need a person go to <strong>Review</strong>.</p>
      </div>
      <div className="tour-row">
        <select value={game ?? ''} onChange={(e) => pickGame(Number(e.target.value))} aria-label="Game">
          <option value="" disabled>Select a game</option>
          {tournament.days.flatMap((d) => d.games).map((g) => (
            <option key={g.number} value={g.number}>{g.label}</option>
          ))}
        </select>
      </div>
      <div className="tour-row">
        <CameraButton onChange={(e) => setFiles(Array.from(e.target.files || []))} />
        <PhotosButton onChange={(e) => setFiles(Array.from(e.target.files || []))} />
        <button type="button" className="tour-grow" onClick={upload} disabled={!files.length || busy || game === null}>
          {busy ? 'Uploading…' : 'Upload Scorecard(s)'}
        </button>
      </div>
      {message && <p className="tour-note">{message}</p>}
      {game === null ? <p className="tour-note">Select a game before uploading.</p> : (
        <p className="tour-note">
          This game: {total} uploaded · {counts.read || 0} read · {(counts.review || 0) + (counts.failed || 0)} need review · {(counts.uploaded || 0) + (counts.reading || 0)} in queue
        </p>
      )}
    </div>
  );
}

// --- Review -------------------------------------------------------------------------

function Review({ token, tournament, onCounts }) {
  const [all, setAll] = useState(false);
  const [cards, setCards] = useState([]);
  const [open, setOpen] = useState(null);

  const refresh = useCallback(() => {
    post('cards', token, { tournament: tournament.id, status: all ? null : 'review,failed,rejected' })
      .then((b) => { setCards(b.cards); onCounts(b.needs_review); })
      .catch(() => {});
  }, [token, tournament.id, all, onCounts]);

  useEffect(() => { refresh(); }, [refresh]);

  const openCard = (cardId) => { setOpen(cardId); window.scrollTo(0, 0); };
  if (open) {
    return <CardEditor token={token} tournament={tournament} id={open}
                       onClose={() => { setOpen(null); refresh(); }} onOpen={openCard} />;
  }
  return (
    <div className="tour-page">
      <div className="tour-help">
        <p>Every card is read by AI. Most are saved straight away; the ones listed here
          need a person. Your job is to check each one against its photo and either fix it,
          have it read again, or reject it.</p>
        <p>A card lands here when a UBN isn&rsquo;t a member or doesn&rsquo;t match the
          name on the card, when the number of players is wrong for the day, when a cell was
          left blank, when the points written on the card don&rsquo;t add up (red), when two
          cards claim the same players and game, or when reading failed.
          Open a card to see why.</p>
        <p>Tick <strong>Show every card</strong> to spot-check cards that were saved without
          review.</p>
      </div>
      <label className="settings-toggle">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
        <span>Show every card, for spot checks</span>
      </label>
      {!cards.length && <p className="tour-note">Nothing to review.</p>}
      <ul className="tour-cards">
        {cards.map((c) => (
          <li key={c.id}>
            <button type="button" className="tour-card" onClick={() => openCard(c.id)}>
              <span className={`tour-pill ${c.status}`}>{STATUS_LABEL[c.status]}</span>
              <span>Game {c.game} · {c.variant}</span>
              <span>{(c.players || []).map((p) => `${p.name} ${p.ubn}`).join(' & ')}</span>
              <span className="tour-faint">{(c.problems || [])[0] || triplet(c.result)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CardEditor({ token, tournament, id, onClose, onOpen }) {
  const [data, setData] = useState(null);
  const [players, setPlayers] = useState([]);
  const [sheets, setSheets] = useState([]);
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    post('card', token, { tournament: tournament.id, id }).then((b) => {
      setData(b);
      const ps = (b.card.players || []).map((p) => ({ name: p.name || '', ubn: p.ubn || '' }));
      while (ps.length < (b.card.players_expected || 1)) ps.push({ name: '', ubn: '' });
      setPlayers(ps);
      const n = b.card.variant === 'double' ? 2 : 1;
      const empty = () => Array.from({ length: 10 }, () => Array(8).fill(''));
      setSheets(b.sheets.length === n ? b.sheets : Array.from({ length: n }, empty));
    }).catch((e) => setError(e.message));
  }, [token, tournament.id, id]);

  // The result is recomputed on every edit, so the organizer sees what will be saved.
  useEffect(() => {
    if (!data) return undefined;
    const timer = setTimeout(() => {
      post('verify', token, { tournament: tournament.id, id,
        players: JSON.stringify(players), sheets: JSON.stringify(sheets) })
        .then(setCheck).catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [token, tournament.id, id, data, players, sheets]);

  const act = async (path, extra) => {
    setBusy(true);
    setError(null);
    try {
      const out = await post(path, token, { tournament: tournament.id, id, ...extra });
      if (path === 'correct' && out.card.status !== 'read') {
        setError((out.card.problems || []).join(' ') || 'Still needs review.');
      } else {
        onClose();
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div className="tour-page"><p>{error || 'Loading…'}</p></div>;
  const card = data.card;
  const checks = check || card.checks || {};
  const keys = (cells) => new Set((cells || []).map(([r, c]) => `${r},${c}`));
  // A double card's highlighted cells are per sheet (checks.sheets); its `errors` and
  // `warnings` name the sheet. A single card's are at the top level.
  const sheetChecks = (i) => (checks.sheets ? checks.sheets[i] : checks) || {};
  const errors = checks.errors || [];
  const double = card.variant === 'double';
  const setCell = (i, r, c, v) => setSheets((prev) => prev.map((s, j) => (j !== i ? s
    : s.map((row, k) => (k !== r ? row : row.map((x, m) => (m === c ? v : x)))))));
  const cellInput = (i, s, r, c, className) => (
    <input value={s[r][COL_INDEX[c]] ?? ''} aria-label={`${c}${r}`} className={className}
           onChange={(e) => setCell(i, r, COL_INDEX[c], e.target.value.replace(/[^0-9xX-]/g, ''))} />
  );
  const setPlayer = (i, field, v) => setPlayers((prev) => prev.map((p, j) => (j === i ? { ...p, [field]: v } : p)));

  return (
    <div className="tour-page tour-editor">
      <div className="tour-row">
        <span className={`tour-pill ${card.status}`}>{STATUS_LABEL[card.status]}</span>
        <span>Game {card.game} · {card.variant} · uploaded {(card.uploaded_at || '').slice(11, 16)}</span>
      </div>
      {(card.problems || []).map((p) => <p key={p} className="tour-error">{p}</p>)}
      {card.duplicate_of && (
        <>
          <p className="tour-note">
            {data.holds_result
              ? 'This card’s result is the one in the standings.'
              : data.duplicate_holds_result
                ? 'The other card’s result is the one in the standings.'
                : 'Neither card’s result is in the standings yet.'}
            {' '}Reject either card and the other one is checked again, and saved if nothing
            else is wrong. A rejected card can be read again.
          </p>
          <button type="button" className="tour-add" onClick={() => onOpen(card.duplicate_of)}>
            Open the other card for these players
          </button>
        </>
      )}
      <div className="tour-editor-cols">
      <div className="tour-editor-photo">
        <a href={data.photo_url} target="_blank" rel="noreferrer" title="Open the photo full size">
          <UprightPhoto src={data.photo_url} rotation={data.balut_eye?.rotation || 0} />
        </a>
      </div>
      <div className="tour-editor-form">
      <div className="tour-help">
        <p>Compare what was read with the photo, and correct it to match the card.</p>
        <p><strong>Players:</strong> type each UBN; the member&rsquo;s name appears beside it,
          which catches a mistyped number. <strong>Remove</strong> anyone read by mistake.</p>
        <p><strong>Cells:</strong> enter every cell exactly as written: a number, or{' '}
          <code>x</code> for a strike in a game or jackpot. The Score and Points written on
          the card are checked against the games, as on the Practice page:{' '}
          <span className="tour-warning">yellow</span> is a warning,{' '}
          <span className="tour-error-text">red</span> must be fixed before you can save. The
          result is always calculated from the games and jackpots, and updates as you type.
          {double && ' A double card has two sheets, A and B; its result is the two added up.'}</p>
        <p><strong>Save result</strong> counts the card. <strong>Read again</strong> sends it
          back to the AI (for example after an outage). <strong>Reject card</strong> is for a
          photo nobody can read: the players&rsquo; game stays empty until a new photo is
          uploaded.</p>
      </div>
      <h3 className="tour-h3">Players</h3>
      {players.map((p, i) => (
        <div className="tour-row" key={i}>
          <input className="tour-input" value={p.ubn} placeholder="UBN" inputMode="numeric"
                 onChange={(e) => setPlayer(i, 'ubn', e.target.value.replace(/\D/g, ''))} />
          <input className="tour-input wide" value={p.name} placeholder="Name"
                 onChange={(e) => setPlayer(i, 'name', e.target.value)} />
          <span className="tour-faint">{check?.member_names?.[i] || 'not a member'}</span>
          {players.length > 1 && (
            <button type="button" className="tour-remove" title="Not a player on this card"
                    onClick={() => setPlayers((prev) => prev.filter((_, j) => j !== i))}>
              Remove
            </button>
          )}
        </div>
      ))}
      {players.length < (card.players_expected || 1) && (
        <button type="button" className="tour-add"
                onClick={() => setPlayers((prev) => [...prev, { name: '', ubn: '' }])}>
          Add a player
        </button>
      )}
      <div className="tour-sheets">
      {sheets.map((s, i) => {
        const warned = keys(sheetChecks(i).warning_cells);
        const errored = keys(sheetChecks(i).error_cells);
        return (
        <div className="tour-scroll" key={i}>
        <table className="tour-grid full">
          <caption>{double ? `Sheet ${'AB'[i]}` : 'The card'}</caption>
          <thead><tr><th />{FULL_COLS.map((c) => <th key={c} className={c === 'S' || c === 'P' ? 'sp' : undefined}>{c}</th>)}</tr></thead>
          <tbody>
            {FULL_ROWS.map((r, k) => (
              <tr key={r}>
                <th>{FULL_ROW_NAMES[k]}</th>
                {FULL_COLS.map((c) => {
                  if (!hasCell(r, c)) return <td key={c} />;
                  const key = `${r},${COL_INDEX[c]}`;
                  const cls = [c === 'S' || c === 'P' ? 'sp' : '',
                    errored.has(key) ? 'error' : warned.has(key) ? 'warn' : ''].join(' ').trim();
                  return (
                    <td key={c}>{cellInput(i, s, r, c, cls || undefined)}</td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        );
      })}
      </div>
      <p className="tour-note tour-result">
        Result: <strong>{triplet(check?.result)}</strong> <span className="tour-faint">points · score · baluts, recomputed as you edit</span>
      </p>
      {(check?.problems || []).map((p) => (
        <p key={p} className={errors.includes(p) ? 'tour-error-text' : 'tour-faint'}>{p}</p>
      ))}
      {(checks.warnings || []).map((w) => <p key={w} className="tour-warning">{w}</p>)}
      {(check?.hints || []).map((p) => <p key={p} className="tour-faint">{p}</p>)}
      {error && <p className="tour-error">{error}</p>}
      <div className="result-actions">
        <button type="button" className="result-secondary" onClick={onClose}>Back</button>
        <button type="button" className="result-secondary" disabled={busy} onClick={() => act('reject')}>Reject card</button>
        <button type="button" className="result-secondary" disabled={busy} onClick={() => act('retry')}>Read again</button>
        <button type="button" disabled={busy || (check?.problems || []).length > 0}
                onClick={() => act('correct', { players: JSON.stringify(players), sheets: JSON.stringify(sheets) })}>
          Save result
        </button>
      </div>
      </div>
      </div>
    </div>
  );
}

// The photo turned upright the way Balut Eye found it (single cards only; the
// rotation is deg CW relative to the browser's own EXIF-oriented rendering), drawn on
// a canvas as the practice page does. Falls back to the plain photo if the canvas
// can't be read (a cross-origin image without CORS) or there is no rotation.
function UprightPhoto({ src, rotation }) {
  const [shown, setShown] = useState(src);
  useEffect(() => {
    const rot = ((rotation % 360) + 360) % 360;
    setShown(src);
    if (!rot) return undefined;
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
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
        setShown(canvas.toDataURL('image/jpeg', 0.9));
      } catch (e) {
        /* tainted canvas: keep the plain photo */
      }
    };
    img.src = src;
    return () => { cancelled = true; };
  }, [src, rotation]);
  // crossOrigin here too: this plain <img> loads the photo first, and without it Chrome
  // caches S3's reply minus the CORS headers (S3 sends no Vary: Origin), then reuses
  // it for the canvas load above, which fails CORS and leaves the photo sideways.
  return <img className="tour-photo" src={shown} crossOrigin="anonymous" alt="The scorecard" />;
}

// --- Standings ----------------------------------------------------------------------

const TRIPLE = ['points', 'score', 'baluts'];

// A day's standings as rows for .ibf/.xlsx: rank, players, UBNs, each game's points,
// score and baluts (blank where not read yet), the totals, and -- with Throwaway card
// on -- which game was left out of the total.
function standingsGrid(table) {
  const head = ['Rank', 'Players', 'UBNs'];
  table.games.forEach((g) => TRIPLE.forEach((k) => head.push(
    `Game ${g.number}${g.variant === 'double' ? ' (double)' : ''} ${k}`)));
  TRIPLE.forEach((k) => head.push(`Total ${k}`));
  if (table.throwaway) head.push('Throwaway game');
  const rows = table.rows.map((r) => {
    const row = [r.rank, r.names.join(' & '), r.ubns.join(' & ') || r.key];
    r.games.forEach((g) => TRIPLE.forEach((k) => row.push(g ? g[k] : '')));
    TRIPLE.forEach((k) => row.push(r.total[k]));
    if (table.throwaway) row.push(r.discarded == null ? '' : table.games[r.discarded].number);
    return row;
  });
  return [head, ...rows];
}

function Standings({ token, tournament, organizer }) {
  const [day, setDay] = useState(() => {
    const d = readNumber('day');
    return tournament.days.some((x) => x.day === d) ? d : tournament.days[0].day;
  });
  useEffect(() => { writeParams({ day }); }, [day]);
  const [throwaway, setThrowaway] = useState(false);
  const [table, setTable] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    const load = () => post('standings', token, { tournament: tournament.id, day, throwaway })
      .then((b) => { if (live) setTable(b); }).catch((e) => live && setError(e.message));
    load();
    const id = setInterval(load, 15000);   // live during the tournament
    return () => { live = false; clearInterval(id); };
  }, [token, tournament.id, day, throwaway]);
  const fileName = `${tournament.id}-day${day}-standings${throwaway ? '-throwaway' : ''}`;

  return (
    <div className="tour-page">
      <div className="tour-row">
        <select value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label="Day">
          {tournament.days.map((d) => (
            <option key={d.day} value={d.day}>{d.label} · {d.players === 2 ? 'teams' : 'individual'}</option>
          ))}
        </select>
      </div>
      {tournament.throwaway && (
        <label className="settings-toggle">
          <input type="checkbox" checked={throwaway} onChange={(e) => setThrowaway(e.target.checked)} />
          <span>Throwaway card: leave out each player&rsquo;s worst game of the day</span>
        </label>
      )}
      <div className="tour-help">
        <p>Each day is ranked on its own; pick another day from the list above. Every cell
          is a game&rsquo;s result: <strong>points · score · baluts</strong>, and Total adds
          up each of the three.</p>
        <p>Players are ranked by total points, then total score, then baluts, highest
          first. Players equal on all three share a rank. A game that hasn&rsquo;t been
          read yet shows as &ldquo;not read yet&rdquo; and counts as nothing, so the table
          fills in as the cards are read.</p>
        {tournament.throwaway && (
          <p>With <strong>Throwaway card</strong> on, each player&rsquo;s worst game of the
            day (fewest points, then lowest score, then fewest baluts) is struck out and left
            out of Total. A game not read yet counts as the worst.</p>
        )}
      </div>
      {organizer && <SubmitToAC token={token} tournament={tournament} />}
      {error && <p className="tour-error">{error}</p>}
      {table && !table.rows.length && <p className="tour-note">No results yet.</p>}
      {table && table.rows.length > 0 && (
        <div className="tour-scroll">
          <table className="tour-standings">
            <thead>
              <tr>
                <th className="num">#</th><th className="sticky">Players</th>
                {table.games.map((g) => <th key={g.number} className="num">Game {g.number}{g.variant === 'double' ? ' · double' : ''}</th>)}
                <th className="sticky-right num">Total</th>
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r) => (
                <tr key={r.key}>
                  <td className="num rank">{r.rank}</td>
                  <td className="sticky">{r.names.join(' & ')}<br /><span className="tour-faint">{r.ubns.join(' & ') || r.key}</span></td>
                  {r.games.map((g, i) => (
                    <td key={i} className={i === r.discarded ? 'num discarded' : 'num'}
                      title={i === r.discarded ? 'Throwaway card: not counted' : undefined}>
                      {g ? <Triplet r={g} /> : <span className="tour-faint">not read yet</span>}
                    </td>
                  ))}
                  <td className="sticky-right num total"><Triplet r={r.total} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {table && table.rows.length > 0 && (
        <div className="tour-row tour-downloads">
          <span className="tour-faint">Download this day&rsquo;s standings:</span>
          <button type="button" onClick={() => downloadIBF(standingsGrid(table), fileName)}>.ibf</button>
          <button type="button" onClick={() => downloadXLSX(standingsGrid(table), fileName, 'Standings')}>.xlsx</button>
        </div>
      )}
    </div>
  );
}

// Organizers only: the tournament's one double game, as a CSV, uploaded and confirmed
// at AC (balutscore.com). The server refuses until every card of that game is done.
function SubmitToAC({ token, tournament }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const doubles = tournament.days.flatMap((d) => d.games.filter((g) => g.variant === 'double')
    .map((g) => ({ ...g, date: new Date(`${d.date}T12:00:00`) })));
  const game = doubles.length === 1 ? doubles[0] : null;

  const submit = () => {
    setAsking(false); setBusy(true); setDone(null); setError(null);
    post('submit-double', token, { tournament: tournament.id })
      .then(setDone).catch((e) => setError(e.message)).finally(() => setBusy(false));
  };

  return (
    <div className="tour-row">
      <button type="button" className="org" title="Organizers only" onClick={() => setAsking(true)}
              disabled={busy}>
        {busy ? 'Submitting…' : 'Submit double game to AC'}
      </button>
      {asking && (
        <div className="terms-overlay" onClick={() => setAsking(false)}>
          <div className="terms-modal login-modal" role="dialog" aria-modal="true"
               aria-labelledby="ac-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="ac-title">Submit to AC</h2>
            <div className="login-body">
              <p>Send the double game{game ? ` (Game ${game.number})` : ''} of <strong>{tournament.name}</strong> to
                AC at balutscore.com, and confirm it there?</p>
              {game && (
                <p className="login-sub">
                  {tournament.branch || 'No branch set'} ·{' '}
                  {game.date.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
                </p>
              )}
            </div>
            <div className="terms-actions">
              <button type="button" className="terms-secondary" onClick={() => setAsking(false)}>
                Cancel
              </button>
              <button type="button" onClick={submit}>Submit</button>
            </div>
          </div>
        </div>
      )}
      {error && <p className="tour-error">{error}</p>}
      {done && (
        <p className="tour-note">
          Game {done.game}: {done.rows} players sent to AC as {done.filename}
          {done.status ? ` (${done.status})` : ''}.
          {done.duplicate ? ' AC says it already had this sheet.' : ''}
          {done.flags.length ? ` AC flagged ${done.flags.length} thing(s) to check.` : ''}
        </p>
      )}
    </div>
  );
}

// --- Config -------------------------------------------------------------------------

// A new tournament: the organizer adds the name and the date; the rest is the usual day.
const blankTournament = (branch) => ({
  name: '', branch, throwaway: false, days: [{
    day: 1, date: '', players: 1, games: [
      { number: 1, variant: 'single' }, { number: 2, variant: 'single' }, { number: 3, variant: 'double' },
    ],
  }],
});

// While no game has a card, days and games are simply numbered in order. Once one has,
// numbers are where its cards are stored, so they stay put and new ones count on.
const renumber = (days) => {
  let n = 0;
  return days.map((d, i) => ({ ...d, day: i + 1, games: d.games.map((g) => ({ ...g, number: ++n })) }));
};

const nextDate = (date) => {
  if (!date) return '';
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
};

function Config({ token, onChanged }) {
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null);   // {id, form}; id null for a new one
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    post('config/list', token).then(setData).catch((e) => setError(e.message));
  }, [token]);
  useEffect(load, [load]);

  const done = () => { setEditing(null); load(); onChanged(); };

  if (error) return <p className="tour-error">{error}</p>;
  if (!data) return <p>Loading…</p>;
  if (editing) {
    return (
      <ConfigEditor token={token} id={editing.id} initial={editing.form} admin={data.admin}
                    branches={data.branches} onDone={done} onCancel={() => setEditing(null)} />
    );
  }
  return (
    <div className="tour-page">
      <div className="tour-help">
        <p>Set up your branch&rsquo;s tournaments: its <strong>name</strong>, its <strong>days</strong>,
          and the <strong>games</strong> played on each. Once a game has a card, that game and the
          tournament&rsquo;s first date are fixed, and the tournament can&rsquo;t be deleted.</p>
      </div>
      <div className="tour-row">
        <button type="button" className="org" onClick={() => setEditing({ id: null, form: blankTournament(data.branch) })}>
          New tournament
        </button>
      </div>
      {data.tournaments.length ? (
        <ul className="tour-cards">
          {data.tournaments.map((t) => (
            <li key={t.id}>
              <button type="button" className="tour-card" onClick={() => setEditing({ id: t.id, form: t })}>
                <strong>{t.name}</strong> <span className="tour-faint">{t.branch} · {t.days[0].date}
                  {' · '}{t.days.length} day{t.days.length === 1 ? '' : 's'}
                  {' · '}{t.days.reduce((a, d) => a + d.games.length, 0)} games</span>
                {t.locked && <span className="tour-pill read">has cards</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="tour-faint">No tournaments yet.</p>}
    </div>
  );
}

function ConfigEditor({ token, id, initial, admin, branches, onDone, onCancel }) {
  const [form, setForm] = useState(() => ({
    name: initial.name, branch: initial.branch, throwaway: !!initial.throwaway,
    days: initial.days.map((d) => ({ ...d, games: d.games.map((g) => ({ ...g })) })),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const locked = !!initial.locked;   // some game has a card
  const dayHasCards = (d) => d.games.some((g) => g.has_cards);

  const setDays = (days) => setForm((f) => ({ ...f, days: locked ? days : renumber(days) }));
  const setDay = (i, fields) => setDays(form.days.map((d, j) => (j === i ? { ...d, ...fields } : d)));
  const maxGame = () => Math.max(0, ...form.days.flatMap((d) => d.games.map((g) => g.number)));
  const addGame = (i) => setDay(i, { games: [...form.days[i].games, { number: maxGame() + 1, variant: 'single' }] });
  const setGame = (i, n, fields) => setDay(i, {
    games: form.days[i].games.map((g) => (g.number === n ? { ...g, ...fields } : g)),
  });
  const removeGame = (i, n) => setDay(i, { games: form.days[i].games.filter((g) => g.number !== n) });
  const addDay = () => {
    const last = form.days[form.days.length - 1];
    setDays([...form.days, {
      day: Math.max(0, ...form.days.map((d) => d.day)) + 1, date: nextDate(last && last.date),
      players: 1, games: [{ number: maxGame() + 1, variant: 'single' }],
    }]);
  };

  const save = () => {
    setBusy(true); setError(null);
    post('config/save', token, { tournament: id, config: JSON.stringify(form) })
      .then(onDone).catch((e) => setError(e.message)).finally(() => setBusy(false));
  };
  const remove = () => {
    setConfirmDelete(false); setBusy(true); setError(null);
    post('config/delete', token, { tournament: id })
      .then(onDone).catch((e) => setError(e.message)).finally(() => setBusy(false));
  };

  return (
    <div className="tour-page">
      <h3 className="tour-h3">{id ? `Edit ${initial.name}` : 'New tournament'}</h3>
      <label className="tour-field">Name
        <input className="tour-input wide" value={form.name} placeholder="e.g. 2027 Seattle Vinbalut"
               onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      {id && <p className="tour-faint">Id {id}: renaming keeps it.</p>}
      <label className="tour-field">Branch
        <select value={form.branch} disabled={!admin || locked}
                onChange={(e) => setForm({ ...form, branch: e.target.value })}>
          {(branches.includes(form.branch) ? branches : [form.branch, ...branches]).map((b) => (
            <option key={b} value={b}>{b}</option>
          ))}
        </select>
      </label>
      <label className="tour-field tour-check">
        <input type="checkbox" checked={form.throwaway}
               onChange={(e) => setForm({ ...form, throwaway: e.target.checked })} />
        Throwaway card: Standings may drop each player&rsquo;s worst game of the day
      </label>

      {form.days.map((d, i) => (
        <fieldset key={d.day} className="tour-day">
          <legend>Day {d.day}</legend>
          <div className="tour-row">
            <label className="tour-field">Date
              <input type="date" className="tour-input wide" value={d.date}
                     disabled={locked && i === 0} onChange={(e) => setDay(i, { date: e.target.value })} />
            </label>
            <label className="tour-field">Players
              <select value={d.players} disabled={dayHasCards(d)}
                      onChange={(e) => setDay(i, { players: Number(e.target.value) })}>
                <option value={1}>Individual</option>
                <option value={2}>Team of two</option>
              </select>
            </label>
            {form.days.length > 1 && !dayHasCards(d) && (
              <button type="button" className="tour-remove" title="Remove this day"
                      onClick={() => setDays(form.days.filter((_, j) => j !== i))}>✕ day</button>
            )}
          </div>
          {d.games.map((g) => (
            <div key={g.number} className="tour-row tour-game">
              <span>Game {g.number}</span>
              <select value={g.variant} disabled={g.has_cards} aria-label={`Game ${g.number} variant`}
                      onChange={(e) => setGame(i, g.number, { variant: e.target.value })}>
                <option value="single">single</option>
                <option value="double">double</option>
              </select>
              {g.has_cards ? <span className="tour-faint">has cards</span> : (
                <button type="button" className="tour-remove" title="Remove this game"
                        onClick={() => removeGame(i, g.number)}>✕</button>
              )}
            </div>
          ))}
          <button type="button" className="tour-add" onClick={() => addGame(i)}>+ Game</button>
        </fieldset>
      ))}
      <button type="button" className="tour-add" onClick={addDay}>+ Day</button>

      {error && <p className="tour-error">{error}</p>}
      <div className="tour-row">
        <button type="button" className="org" onClick={save} disabled={busy || !form.name.trim()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>Cancel</button>
        {id && !locked && (confirmDelete ? (
          <>
            <span className="tour-note">Delete {initial.name}?</span>
            <button type="button" className="tour-remove" onClick={remove} disabled={busy}>Yes, delete</button>
            <button type="button" onClick={() => setConfirmDelete(false)}>No</button>
          </>
        ) : (
          <button type="button" className="tour-remove" onClick={() => setConfirmDelete(true)} disabled={busy}>
            Delete tournament
          </button>
        ))}
      </div>
    </div>
  );
}

export default Tournament;
