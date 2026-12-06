import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isCreatorUsername,
  midiToLabel,
  SYNTH_SCALE_NOTES,
  type AuthUser,
  type DonationRecord,
  type PublishedBeatMeta,
  type SnapshotMeta,
  type WaveformType,
} from '../shared/types.ts';
import { stepKey } from '../shared/yjsSchema.ts';
import { validatePassword, validateUsername } from '../shared/validation.ts';
import { recordWalkmanReel } from './audio/reelExporter.ts';
import { LookaheadScheduler } from './audio/scheduler.ts';
import {
  getUiSfxEnabled,
  playWalkmanClick,
  setUiSfxEnabled,
} from './audio/uiClickSfx.ts';
import { downloadBlob, renderLoopToWav } from './audio/wavExporter.ts';
import { useLoopRoom } from './collab/useLoopRoom.ts';
import { InfoTip } from './components/InfoTip.tsx';
import { LegalModal, type LegalTab } from './components/LegalModal.tsx';
import { PianoRollCanvas } from './components/PianoRollCanvas.tsx';

function getRoomIdFromUrl(): string {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('room');
  if (raw && raw.trim().length > 0) {
    return raw.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '').slice(0, 40) || 'studio-01';
  }
  const defaultRoom = 'studio-01';
  if (!params.get('beat')) {
    const nextUrl = `${window.location.pathname}?room=${defaultRoom}`;
    window.history.replaceState(null, '', nextUrl);
  }
  return defaultRoom;
}

interface NotePopoverState {
  trackId: string;
  step: number;
  currentNote: number;
  x: number;
  y: number;
}

export default function App() {
  const [roomId, setRoomId] = useState<string>(getRoomIdFromUrl);
  const {
    status,
    settings,
    tracks,
    steps,
    pianoRoll,
    peers,
    userProfile,
    canUndo,
    canRedo,
    latestSnapshotRef,
    updateUserName,
    setHoveredCell,
    setPeerSupporter,
    setSelectedTrackAwareness,
    toggleStep,
    setStepNote,
    setPianoRollCell,
    clearPianoRoll,
    applyPianoStencil,
    updateSetting,
    updateTrack,
    updateTrackSynth,
    clearTrack,
    loadQuickPreset,
    undo,
    redo,
  } = useLoopRoom(roomId);

  const [viewMode, setViewMode] = useState<'sequencer' | 'pianoroll'>('sequencer');
  const [sfxOn, setSfxOn] = useState<boolean>(getUiSfxEnabled);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadStep, setPlayheadStep] = useState<number | null>(null);
  const [selectedSynthId, setSelectedSynthId] = useState<string>('lead');
  const [notePopover, setNotePopover] = useState<NotePopoverState | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [supportersOpen, setSupportersOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [donations, setDonations] = useState<DonationRecord[]>([]);
  const [theme, setTheme] = useState<'tape' | 'gameboy' | 'charcoal' | 'brass'>(() => {
    const saved = localStorage.getItem('looproom:theme');
    return saved === 'gameboy' || saved === 'charcoal' || saved === 'brass' ? saved : 'tape';
  });
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingLabel, setExportingLabel] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [snapshotName, setSnapshotName] = useState('');
  const [busySnapAction, setBusySnapAction] = useState(false);

  // Auth & Public Beat Gallery state
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('register');
  const [authUsername, setAuthUsername] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authConsent, setAuthConsent] = useState(false);
  const [authHp, setAuthHp] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Account Management (Sign Out / Delete Account) & Legal / Cookie State
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const [cookieChoice, setCookieChoice] = useState<'essential' | 'all' | null>(() => {
    const saved = localStorage.getItem('looproom:cookies');
    return saved === 'essential' || saved === 'all' ? saved : null;
  });

  // Aternos-style 10-second unskippable Adblock Notice (skipped for Supporters)
  const [adblockModalOpen, setAdblockModalOpen] = useState(false);
  const [adblockCountdown, setAdblockCountdown] = useState(10);
  const [rotateDismissed, setRotateDismissed] = useState(false);

  const requireAuth = useCallback(
    (reason: string, onAuthed: () => void) => {
      if (authUser) {
        onAuthed();
        return;
      }
      playWalkmanClick('soft');
      setAuthError(null);
      setAuthNotice(reason);
      setAuthModalOpen(true);
    },
    [authUser],
  );

  const [galleryBeats, setGalleryBeats] = useState<PublishedBeatMeta[]>([]);
  const [publishTitle, setPublishTitle] = useState('');
  const [publishNotice, setPublishNotice] = useState<string | null>(null);

  const schedulerRef = useRef<LookaheadScheduler | null>(null);

  useEffect(() => {
    setPeerSupporter(Boolean(authUser?.isSupporter));
  }, [authUser, setPeerSupporter]);

  useEffect(() => {
    if (theme === 'tape' || !authUser?.isSupporter) {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = theme;
    }
    localStorage.setItem('looproom:theme', theme);
  }, [theme, authUser?.isSupporter]);

  useEffect(() => {
    if (supportersOpen) {
      void fetch('/api/donations')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { donations?: DonationRecord[] } | null) => {
          if (d?.donations) setDonations(d.donations);
        })
        .catch(() => {});
    }
  }, [supportersOpen]);

  // Adblock detection (Aternos-style 10s unskippable notice for non-supporters)
  useEffect(() => {
    if (authUser?.isSupporter) {
      setAdblockModalOpen(false);
      return;
    }
    if (sessionStorage.getItem('looproom:adblock_ack') === '1') return;

    const bait = document.createElement('div');
    bait.className = 'adsbox ad-banner pub_300x250';
    bait.style.cssText =
      'width: 1px; height: 1px; position: fixed; left: -9999px; top: -9999px; pointer-events: none;';
    bait.innerHTML = '&nbsp;';
    document.body.appendChild(bait);

    const timer = setTimeout(() => {
      const style = window.getComputedStyle(bait);
      const blocked =
        bait.offsetHeight === 0 ||
        style.display === 'none' ||
        style.visibility === 'hidden';
      bait.remove();
      if (blocked) {
        setAdblockCountdown(10);
        setAdblockModalOpen(true);
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      bait.remove();
    };
  }, [authUser?.isSupporter]);

  useEffect(() => {
    if (!adblockModalOpen || adblockCountdown <= 0) return;
    const t = setTimeout(() => setAdblockCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [adblockModalOpen, adblockCountdown]);

  // Optional Cloudflare Turnstile widget loader when VITE_TURNSTILE_SITE_KEY is configured
  useEffect(() => {
    const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY;
    if (!authModalOpen || !siteKey) return;
    const win = window as unknown as {
      turnstile?: {
        render: (el: string, opts: { sitekey: string; callback: (t: string) => void }) => void;
      };
    };
    const renderWidget = () => {
      const container = document.getElementById('turnstile-box');
      if (container && win.turnstile) {
        container.innerHTML = '';
        win.turnstile.render('#turnstile-box', {
          sitekey: siteKey,
          callback: (tok: string) => setTurnstileToken(tok),
        });
      }
    };
    if (win.turnstile) {
      renderWidget();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = renderWidget;
    document.head.appendChild(script);
  }, [authModalOpen]);

  useEffect(() => {
    const scheduler = new LookaheadScheduler(
      () => latestSnapshotRef.current,
      (step) => setPlayheadStep(step),
    );
    schedulerRef.current = scheduler;
    return () => {
      scheduler.dispose();
      schedulerRef.current = null;
    };
  }, [latestSnapshotRef]);

  // Check existing HttpOnly session on mount & handle ?beat=<slug> shared links
  useEffect(() => {
    void fetch('/api/auth/me')
      .then((r) => r.json())
      .then((d: { user: AuthUser | null }) => {
        if (d.user) {
          setAuthUser(d.user);
          updateUserName(d.user.username);
        }
      })
      .catch(() => {});

    const params = new URLSearchParams(window.location.search);
    const beatSlug = params.get('beat');
    if (beatSlug) {
      void fetch(`/api/beats/${encodeURIComponent(beatSlug)}/load`, { method: 'POST' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { roomId?: string } | null) => {
          if (d?.roomId) {
            const nextUrl = `${window.location.pathname}?room=${encodeURIComponent(d.roomId)}`;
            window.history.replaceState(null, '', nextUrl);
            setRoomId(d.roomId);
          }
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      schedulerRef.current?.stop();
      setIsPlaying(false);
      setRoomId(getRoomIdFromUrl());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateToRoom = useCallback((nextRoomId: string) => {
    schedulerRef.current?.stop();
    setIsPlaying(false);
    setDrawerOpen(false);
    setGalleryOpen(false);
    const nextUrl = `${window.location.pathname}?room=${encodeURIComponent(nextRoomId)}`;
    window.history.pushState(null, '', nextUrl);
    setRoomId(nextRoomId);
  }, []);

  const togglePlayback = useCallback(() => {
    const sched = schedulerRef.current;
    if (!sched) return;
    playWalkmanClick('clunk');
    if (sched.getPlaying()) {
      sched.stop();
      setIsPlaying(false);
    } else {
      sched.start();
      setIsPlaying(true);
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (e.key === 'Escape') {
        setNotePopover(null);
        setExportMenuOpen(false);
        setDrawerOpen(false);
        setGalleryOpen(false);
        setAuthModalOpen(false);
        return;
      }

      if (isInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayback();
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((mod && e.shiftKey && e.key.toLowerCase() === 'z') || (mod && e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlayback, undo, redo]);

  const fetchSnapshots = useCallback(async () => {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/snapshots`);
      if (!res.ok) return;
      const data = (await res.json()) as { snapshots: SnapshotMeta[] };
      setSnapshots(data.snapshots);
    } catch {
      // Ignore network hiccup
    }
  }, [roomId]);

  const fetchGalleryBeats = useCallback(async () => {
    try {
      const res = await fetch('/api/beats');
      if (!res.ok) return;
      const data = (await res.json()) as { beats: PublishedBeatMeta[] };
      setGalleryBeats(data.beats);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    if (drawerOpen) void fetchSnapshots();
  }, [drawerOpen, fetchSnapshots]);

  useEffect(() => {
    if (galleryOpen) void fetchGalleryBeats();
  }, [galleryOpen, fetchGalleryBeats]);

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busySnapAction) return;
    playWalkmanClick('soft');
    setBusySnapAction(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/snapshots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: snapshotName.trim() || `Take ${snapshots.length + 1}`,
          createdBy: authUser?.username ?? userProfile.name,
        }),
      });
      if (res.ok) {
        setSnapshotName('');
        await fetchSnapshots();
      }
    } finally {
      setBusySnapAction(false);
    }
  };

  const handleRestoreSnapshot = async (snapshotId: string) => {
    if (busySnapAction) return;
    playWalkmanClick('clunk');
    setBusySnapAction(true);
    try {
      await fetch(
        `/api/rooms/${encodeURIComponent(roomId)}/snapshots/${encodeURIComponent(snapshotId)}/restore`,
        { method: 'POST' },
      );
    } finally {
      setBusySnapAction(false);
    }
  };

  const handleDeleteSnapshot = async (snapshotId: string) => {
    playWalkmanClick('soft');
    await fetch(
      `/api/rooms/${encodeURIComponent(roomId)}/snapshots/${encodeURIComponent(snapshotId)}`,
      { method: 'DELETE' },
    );
    await fetchSnapshots();
  };

  const handleForkRoom = async (snapshotId?: string) => {
    if (busySnapAction) return;
    playWalkmanClick('clunk');
    setBusySnapAction(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/fork`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshotId ? { snapshotId } : {}),
      });
      if (res.ok) {
        const data = (await res.json()) as { roomId: string };
        navigateToRoom(data.roomId);
      }
    } finally {
      setBusySnapAction(false);
    }
  };

  const handleExportWav = async (trackId?: string) => {
    playWalkmanClick('soft');
    setExportMenuOpen(false);
    setExportingLabel(trackId ?? 'master');
    try {
      const blob = await renderLoopToWav(latestSnapshotRef.current, trackId);
      const suffix = trackId ? `-${trackId}` : '-master';
      downloadBlob(blob, `${roomId}${suffix}-${settings.bpm}bpm.wav`);
    } finally {
      setExportingLabel(null);
    }
  };

  const handleExportReel = async () => {
    if (!schedulerRef.current) return;
    playWalkmanClick('clunk');
    setExportMenuOpen(false);
    setExportingLabel('REEL 0%');
    try {
      await recordWalkmanReel(
        schedulerRef.current,
        () => latestSnapshotRef.current,
        selectedSynthId,
        roomId,
        (pct) => setExportingLabel(`REEL ${pct}%`),
      );
    } finally {
      setExportingLabel(null);
    }
  };

  const handleCopyInvite = async () => {
    playWalkmanClick('soft');
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1600);
    } catch {
      // Ignore
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    playWalkmanClick('soft');
    setAuthError(null);

    const trimmedUser = authUsername.trim();
    if (authMode === 'register') {
      if (!authConsent) {
        setAuthError('You must agree to the Privacy Policy and Terms of Service to sign up.');
        return;
      }
      const userErr = validateUsername(trimmedUser);
      if (userErr) {
        setAuthError(userErr);
        return;
      }
      const passErr = validatePassword(authPassword, trimmedUser);
      if (passErr) {
        setAuthError(passErr);
        return;
      }
    }

    setAuthBusy(true);
    try {
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: authUsername,
          password: authPassword,
          consent: authConsent,
          hp: authHp,
          turnstileToken,
        }),
      });
      const data = (await res.json()) as { user?: AuthUser; error?: string };
      if (!res.ok || !data.user) {
        setAuthError(data.error ?? 'Authentication failed');
        return;
      }
      setAuthUser(data.user);
      updateUserName(data.user.username);
      setAuthPassword('');
      setAuthNotice(null);
      setAuthModalOpen(false);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    playWalkmanClick('soft');
    await fetch('/api/auth/logout', { method: 'POST' });
    setAuthUser(null);
    setAccountModalOpen(false);
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteBusy) return;
    playWalkmanClick('clunk');
    setDeleteError(null);
    setDeleteBusy(true);
    try {
      const res = await fetch('/api/auth/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: deletePassword }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setDeleteError(data.error ?? 'Could not delete account.');
        return;
      }
      setAuthUser(null);
      setDeletePassword('');
      setAccountModalOpen(false);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handlePublishBeat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser) {
      setGalleryOpen(false);
      setAuthModalOpen(true);
      return;
    }
    playWalkmanClick('clunk');
    setPublishNotice(null);
    const res = await fetch('/api/beats', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId,
        title: publishTitle.trim() || `${authUser.username}'s LoopRoom Beat`,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { beat: PublishedBeatMeta };
      setPublishTitle('');
      const shareUrl = `${window.location.origin}/?beat=${data.beat.slug}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        setPublishNotice(`Published & share link copied: ${shareUrl}`);
      } catch {
        setPublishNotice(`Published! Share link: ${shareUrl}`);
      }
      await fetchGalleryBeats();
    }
  };

  const handleLoadPublishedBeat = async (slug: string) => {
    playWalkmanClick('clunk');
    const res = await fetch(`/api/beats/${encodeURIComponent(slug)}/load`, { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as { roomId: string };
      navigateToRoom(data.roomId);
    }
  };

  const handleLikeBeat = async (slug: string) => {
    playWalkmanClick('paint');
    const res = await fetch(`/api/beats/${encodeURIComponent(slug)}/like`, { method: 'POST' });
    if (res.ok) {
      const data = (await res.json()) as { likes: number };
      setGalleryBeats((prev) =>
        prev.map((b) => (b.slug === slug ? { ...b, likes: data.likes } : b)),
      );
    }
  };

  const synthTracks = useMemo(() => tracks.filter((t) => t.kind === 'synth'), [tracks]);
  const selectedSynth = useMemo(
    () => synthTracks.find((t) => t.id === selectedSynthId) ?? synthTracks[0],
    [synthTracks, selectedSynthId],
  );

  const stepIndices = useMemo(
    () => Array.from({ length: settings.stepCount }, (_, i) => i),
    [settings.stepCount],
  );

  const peerCellMap = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const p of peers) {
      if (p.hoveredCell) {
        map.set(stepKey(p.hoveredCell.trackId, p.hoveredCell.step), {
          name: p.name,
          color: p.color,
        });
      }
    }
    return map;
  }, [peers]);

  return (
    <div className="studio-shell">
      {/* Top Transport & Room Bar */}
      <header className="transport-bar">
        <div className="transport-row">
          <div className="brand-group">
            <div className="brand-mark">LOOPROOM</div>
            <div className="room-badge" title={`WebSocket status: ${status}`}>
              <span className={`status-dot ${status}`} />
              <span>{roomId}</span>
            </div>
            <button type="button" className="hw-btn small" onClick={handleCopyInvite}>
              {copiedLink ? 'COPIED URL' : 'COPY LINK'}
            </button>
          </div>

          <div className="action-group">
            <button
              type="button"
              className="hw-btn small"
              onClick={() => {
                const next = !sfxOn;
                setUiSfxEnabled(next);
                setSfxOn(next);
                if (next) playWalkmanClick('clunk');
              }}
              title="Toggle mechanical button click SFX"
            >
              SFX: {sfxOn ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              className="hw-btn small"
              onClick={() =>
                requireAuth('Sign in to fork this room into your own copy.', () => {
                  void handleForkRoom();
                })
              }
              disabled={busySnapAction}
              title="Copy this room into a brand-new URL"
            >
              FORK {!authUser && <span className="lock-badge">🔒</span>}
            </button>
            <button
              type="button"
              className="hw-btn small"
              onClick={() =>
                requireAuth('Sign in to save & restore beat snapshots.', () => {
                  playWalkmanClick('soft');
                  setDrawerOpen(true);
                })
              }
            >
              SNAPSHOTS {!authUser && <span className="lock-badge">🔒</span>}
            </button>
            <button
              type="button"
              className="hw-btn small"
              onClick={() =>
                requireAuth('Sign in to open the Beat Gallery and share creations.', () => {
                  playWalkmanClick('soft');
                  setGalleryOpen(true);
                })
              }
            >
              GALLERY {!authUser && <span className="lock-badge">🔒</span>}
            </button>
            <button
              type="button"
              className="hw-btn small accent"
              onClick={() => {
                playWalkmanClick('soft');
                setSupportersOpen(true);
              }}
              title="Ko-fi Donators Wall & Supporter Hardware Themes"
            >
              ♥ SUPPORTERS
            </button>
            <div className="export-wrap">
              <button
                type="button"
                className="hw-btn small"
                disabled={exportingLabel !== null}
                onClick={() =>
                  requireAuth('Sign in to export WAV audio, stems, and Tape Reel videos.', () => {
                    playWalkmanClick('soft');
                    setExportMenuOpen((v) => !v);
                  })
                }
              >
                {exportingLabel ? exportingLabel : 'EXPORT ▾'} {!authUser && <span className="lock-badge">🔒</span>}
              </button>
              {exportMenuOpen && (
                <div className="export-menu">
                  <button
                    type="button"
                    className="export-item"
                    onClick={() => void handleExportReel()}
                  >
                    TAPE REEL VIDEO (.WEBM)
                  </button>
                  <button
                    type="button"
                    className="export-item"
                    onClick={() => void handleExportWav()}
                  >
                    MASTER MIXDOWN (.WAV)
                  </button>
                  <div className="export-divider" />
                  {tracks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="export-item"
                      onClick={() => void handleExportWav(t.id)}
                    >
                      STEM: {t.shortName} — {t.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {authUser ? (
              <button
                type="button"
                className={`hw-btn small ${
                  isCreatorUsername(authUser.username)
                    ? 'creator-nameplate'
                    : authUser.isSupporter
                      ? 'supporter-nameplate'
                      : 'play-active'
                }`}
                onClick={() => {
                  playWalkmanClick('soft');
                  setDeleteError(null);
                  setDeletePassword('');
                  setAccountModalOpen(true);
                }}
                title="Account settings, sign out, or delete account"
              >
                {isCreatorUsername(authUser.username) ? '★ ' : ''}@{authUser.username} ▾
              </button>
            ) : (
              <button
                type="button"
                className="hw-btn small accent"
                onClick={() => {
                  playWalkmanClick('soft');
                  setAuthNotice(null);
                  setAuthModalOpen(true);
                }}
              >
                SIGN IN / UP
              </button>
            )}
          </div>
        </div>

        <div className="transport-row">
          <div className="transport-controls">
            <button
              type="button"
              className={`hw-btn ${isPlaying ? 'play-active' : 'accent'}`}
              onClick={togglePlayback}
            >
              {isPlaying ? '■ STOP' : '▶ PLAY'}
            </button>

            <div className="mode-tabs">
              <button
                type="button"
                className={`hw-btn small ${viewMode === 'sequencer' ? 'play-active' : ''}`}
                onClick={() => {
                  playWalkmanClick('soft');
                  setViewMode('sequencer');
                }}
              >
                STEP MATRIX
              </button>
              <button
                type="button"
                className={`hw-btn small ${viewMode === 'pianoroll' ? 'accent' : ''}`}
                onClick={() => {
                  playWalkmanClick('soft');
                  setViewMode('pianoroll');
                }}
              >
                DRAW BEAT
              </button>
            </div>

            <button
              type="button"
              className="hw-btn small"
              disabled={!canUndo}
              onClick={() => {
                playWalkmanClick('soft');
                undo();
              }}
              title="Undo only your edits (Ctrl+Z)"
            >
              UNDO
            </button>
            <button
              type="button"
              className="hw-btn small"
              disabled={!canRedo}
              onClick={() => {
                playWalkmanClick('soft');
                redo();
              }}
              title="Redo your edits (Ctrl+Shift+Z)"
            >
              REDO
            </button>
          </div>

          <div className="transport-controls">
            <div className="param-readout">
              <label htmlFor="bpm-input">BPM</label>
              <InfoTip text="Beats Per Minute — controls how fast or slow your beat plays." />
              <input
                type="range"
                min={60}
                max={180}
                value={settings.bpm}
                onChange={(e) => updateSetting('bpm', Number(e.target.value))}
                style={{ width: 72, accentColor: 'var(--walkman-blue)' }}
                aria-label="BPM slider"
              />
              <input
                id="bpm-input"
                className="bpm-input"
                type="number"
                min={60}
                max={180}
                value={settings.bpm}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    updateSetting('bpm', Math.min(180, Math.max(60, v)));
                  }
                }}
              />
            </div>

            <div className="param-readout">
              <label htmlFor="swing-slider">SWING</label>
              <InfoTip text="Adds a bouncy human groove by delaying every second 16th note slightly." />
              <input
                id="swing-slider"
                type="range"
                min={0}
                max={45}
                value={Math.round(settings.swing * 100)}
                onChange={(e) => updateSetting('swing', Number(e.target.value) / 100)}
                style={{ width: 64, accentColor: 'var(--walkman-blue)' }}
              />
              <span>{Math.round(settings.swing * 100)}%</span>
            </div>

            <div className="param-readout">
              <label>STEPS</label>
              <InfoTip text="Loop length: 16 steps = 1 bar, 32 steps = 2 bars." />
              <button
                type="button"
                className={`hw-btn small ${settings.stepCount === 16 ? 'play-active' : ''}`}
                onClick={() => {
                  playWalkmanClick('soft');
                  updateSetting('stepCount', 16);
                }}
              >
                16
              </button>
              <button
                type="button"
                className={`hw-btn small ${settings.stepCount === 32 ? 'play-active' : ''}`}
                onClick={() => {
                  playWalkmanClick('soft');
                  updateSetting('stepCount', 32);
                }}
              >
                32
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Quick Beats Preset Bar (Available to Everyone, No Login Required) */}
      <div className="quick-beats-bar">
        <div className="quick-beats-group">
          <span className="quick-beats-label">QUICK BEATS</span>
          <InfoTip text="Jump right in! Pick a starter beat, press PLAY (or Spacebar), and tap pads to remix it." />
          <button
            type="button"
            className="hw-btn small"
            onClick={() => {
              playWalkmanClick('clunk');
              loadQuickPreset('house');
            }}
          >
            HOUSE 122
          </button>
          <button
            type="button"
            className="hw-btn small"
            onClick={() => {
              playWalkmanClick('clunk');
              loadQuickPreset('lofi');
            }}
          >
            LO-FI 84
          </button>
          <button
            type="button"
            className="hw-btn small"
            onClick={() => {
              playWalkmanClick('clunk');
              loadQuickPreset('trap');
            }}
          >
            TRAP 140
          </button>
          <button
            type="button"
            className="hw-btn small"
            onClick={() => {
              playWalkmanClick('soft');
              loadQuickPreset('clear');
            }}
          >
            CLEAR ALL
          </button>
        </div>
        <div className="shortcut-hint">
          {authUser
            ? `Signed in as @${authUser.username} · All features unlocked`
            : 'Guest mode: play & draw quick beats free · Sign in to Export, Fork, Save Snapshots & Share'}
        </div>
      </div>

      {/* Peers & Shortcuts Bar */}
      <div className="peers-strip">
        <div className="peer-list">
          <div
            className={`peer-tag ${
              authUser && isCreatorUsername(authUser.username)
                ? 'creator-nameplate'
                : authUser?.isSupporter
                  ? 'supporter-nameplate'
                  : ''
            }`}
            title="Your handle in this room (click to edit)"
          >
            <span className="peer-swatch" style={{ background: userProfile.color }} />
            <input
              className="peer-name-input"
              value={userProfile.name}
              onChange={(e) => updateUserName(e.target.value)}
              aria-label="Your producer handle"
            />
            <span style={{ opacity: 0.75 }}>
              {authUser && isCreatorUsername(authUser.username) ? '(creator)' : '(you)'}
            </span>
          </div>
          {peers.map((p) => {
            const peerClass =
              p.isSupporter && isCreatorUsername(p.name)
                ? 'creator-nameplate'
                : p.isSupporter
                  ? 'supporter-nameplate'
                  : '';
            return (
              <div key={p.clientId} className={`peer-tag ${peerClass}`}>
                <span className="peer-swatch" style={{ background: p.color }} />
                <span>
                  {p.isSupporter && isCreatorUsername(p.name) ? '★ ' : ''}
                  {p.name}
                </span>
              </div>
            );
          })}
        </div>
        <div className="shortcut-hint">
          SPACE: play/stop · DRAW BEAT: paint skulls/notes · RIGHT-CLICK synth pad: change note · CTRL+Z: personal undo
        </div>
      </div>

      {/* Main View: Step Matrix OR FL-Style Draw Beat Piano Roll */}
      {viewMode === 'pianoroll' && selectedSynth ? (
        <PianoRollCanvas
          synthTracks={synthTracks}
          selectedTrack={selectedSynth}
          stepCount={settings.stepCount}
          playheadStep={playheadStep}
          pianoRoll={pianoRoll}
          onSelectTrack={(id) => {
            setSelectedSynthId(id);
            setSelectedTrackAwareness(id);
          }}
          onPaintCell={setPianoRollCell}
          onApplyStencil={applyPianoStencil}
          onClearCanvas={clearPianoRoll}
          onAuditionNote={(track, midi) => schedulerRef.current?.previewTrackNote(track, midi)}
        />
      ) : (
        <section className="sequencer-deck" aria-label="Step Sequencer">
          <div className="seq-grid-wrap">
            <div className="seq-ruler">
              <div className="seq-ruler-label">TRACK / MIX</div>
              <div
                className="step-numbers"
                style={{ gridTemplateColumns: `repeat(${settings.stepCount}, minmax(0, 1fr))` }}
              >
                {stepIndices.map((idx) => (
                  <div
                    key={idx}
                    className={`step-num ${idx % 4 === 0 ? 'beat-start' : ''} ${
                      playheadStep === idx ? 'is-playhead' : ''
                    }`}
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </div>
                ))}
              </div>
            </div>

            {tracks.map((track) => {
              const isSelectedSynth = track.kind === 'synth' && selectedSynth?.id === track.id;
              return (
                <div
                  key={track.id}
                  className={`track-row ${isSelectedSynth ? 'selected-synth' : ''}`}
                >
                  <div className="track-header">
                    <button
                      type="button"
                      className="track-id-btn"
                      onClick={() => {
                        playWalkmanClick('soft');
                        if (track.kind === 'synth') {
                          setSelectedSynthId(track.id);
                          setSelectedTrackAwareness(track.id);
                        }
                        schedulerRef.current?.previewTrackNote(track);
                      }}
                      title={
                        track.kind === 'synth'
                          ? 'Select synth in inspector & audition'
                          : 'Audition drum sound'
                      }
                    >
                      <span className={`track-code ${track.kind}`}>{track.shortName}</span>
                      <span className="track-title">{track.name}</span>
                    </button>

                    <div className="track-controls">
                      <button
                        type="button"
                        className={`mini-toggle ${track.muted ? 'muted' : ''}`}
                        onClick={() => {
                          playWalkmanClick('soft');
                          updateTrack(track.id, { muted: !track.muted });
                        }}
                        title="Mute track"
                      >
                        M
                      </button>
                      <button
                        type="button"
                        className={`mini-toggle ${track.solo ? 'soloed' : ''}`}
                        onClick={() => {
                          playWalkmanClick('soft');
                          updateTrack(track.id, { solo: !track.solo });
                        }}
                        title="Solo track"
                      >
                        S
                      </button>
                      <input
                        type="range"
                        className="vol-slider"
                        min={0}
                        max={100}
                        value={Math.round(track.volume * 100)}
                        onChange={(e) =>
                          updateTrack(track.id, { volume: Number(e.target.value) / 100 })
                        }
                        title={`Volume: ${Math.round(track.volume * 100)}%`}
                      />
                      <button
                        type="button"
                        className="mini-toggle"
                        onClick={() => {
                          playWalkmanClick('soft');
                          clearTrack(track.id);
                        }}
                        title="Clear track steps"
                      >
                        ×
                      </button>
                    </div>
                  </div>

                  <div
                    className="steps-row"
                    style={{ gridTemplateColumns: `repeat(${settings.stepCount}, minmax(0, 1fr))` }}
                  >
                    {stepIndices.map((stepIdx) => {
                      const key = stepKey(track.id, stepIdx);
                      const cell = steps.get(key);
                      const isActive = Boolean(cell?.active);
                      const isAltBeat = Math.floor(stepIdx / 4) % 2 === 1;
                      const isPlayhead = playheadStep === stepIdx;
                      const peerCursor = peerCellMap.get(key);
                      const noteValue = cell?.note ?? track.defaultNote ?? 60;

                      return (
                        <button
                          key={stepIdx}
                          type="button"
                          className={[
                            'step-pad',
                            isAltBeat ? 'alt-beat' : '',
                            isActive
                              ? track.kind === 'drum'
                                ? 'active-drum'
                                : 'active-synth'
                              : '',
                            isPlayhead ? 'is-playhead' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onMouseEnter={() => setHoveredCell({ trackId: track.id, step: stepIdx })}
                          onMouseLeave={() => setHoveredCell(null)}
                          onClick={(e) => {
                            if (track.kind === 'synth' && e.shiftKey) {
                              playWalkmanClick('soft');
                              const rect = e.currentTarget.getBoundingClientRect();
                              setSelectedSynthId(track.id);
                              setNotePopover({
                                trackId: track.id,
                                step: stepIdx,
                                currentNote: noteValue,
                                x: Math.min(window.innerWidth - 230, rect.left),
                                y: Math.min(window.innerHeight - 190, rect.bottom + 6),
                              });
                              return;
                            }
                            playWalkmanClick('soft');
                            toggleStep(track.id, stepIdx, track.defaultNote);
                            if (!isActive) {
                              schedulerRef.current?.previewTrackNote(track, noteValue);
                            }
                          }}
                          onContextMenu={(e) => {
                            if (track.kind !== 'synth') return;
                            e.preventDefault();
                            playWalkmanClick('soft');
                            const rect = e.currentTarget.getBoundingClientRect();
                            setSelectedSynthId(track.id);
                            setNotePopover({
                              trackId: track.id,
                              step: stepIdx,
                              currentNote: noteValue,
                              x: Math.min(window.innerWidth - 230, rect.left),
                              y: Math.min(window.innerHeight - 190, rect.bottom + 6),
                            });
                          }}
                        >
                          {peerCursor && (
                            <span
                              className="peer-cursor-ring"
                              style={{ borderColor: peerCursor.color }}
                              title={`${peerCursor.name} is here`}
                            />
                          )}
                          {track.kind === 'synth' && isActive ? (
                            <span className="step-note-label">{midiToLabel(noteValue)}</span>
                          ) : (
                            <span className="step-pad-led" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Synth Inspector Deck */}
      {selectedSynth && selectedSynth.synth && (
        <section className="synth-deck" aria-label="Synth Inspector">
          <div className="synth-deck-header">
            <div className="synth-tabs">
              {synthTracks.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className={`synth-tab ${selectedSynth.id === st.id ? 'active' : ''}`}
                  onClick={() => {
                    playWalkmanClick('soft');
                    setSelectedSynthId(st.id);
                    setSelectedTrackAwareness(st.id);
                  }}
                >
                  {st.shortName} · {st.name}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="hw-btn small"
              onClick={() => {
                playWalkmanClick('soft');
                schedulerRef.current?.previewTrackNote(selectedSynth);
              }}
            >
              TEST NOTE ({midiToLabel(selectedSynth.defaultNote ?? 60)})
            </button>
          </div>

          <div className="synth-params-grid">
            <div className="synth-param-box">
              <div className="synth-param-top">
                <span>
                  Waveform <InfoTip text="Shape of the raw synth sound: SAW (bright), SQU (hollow/retro), TRI (soft), SIN (pure sub)." />
                </span>
                <span>{selectedSynth.synth.waveform.toUpperCase()}</span>
              </div>
              <div className="wave-pills">
                {(['sawtooth', 'square', 'triangle', 'sine'] as WaveformType[]).map((wf) => (
                  <button
                    key={wf}
                    type="button"
                    className={`wave-btn ${selectedSynth.synth?.waveform === wf ? 'active' : ''}`}
                    onClick={() => {
                      playWalkmanClick('soft');
                      updateTrackSynth(selectedSynth.id, { waveform: wf });
                    }}
                  >
                    {wf.slice(0, 3)}
                  </button>
                ))}
              </div>
            </div>

            <div className="synth-param-box">
              <div className="synth-param-top">
                <span>
                  Cutoff <InfoTip text="Brightness filter: lower = muffled & warm, higher = bright & sharp." />
                </span>
                <span>{Math.round(selectedSynth.synth.cutoff)} Hz</span>
              </div>
              <input
                type="range"
                min={120}
                max={8000}
                step={20}
                value={selectedSynth.synth.cutoff}
                onChange={(e) =>
                  updateTrackSynth(selectedSynth.id, { cutoff: Number(e.target.value) })
                }
              />
            </div>

            <div className="synth-param-box">
              <div className="synth-param-top">
                <span>
                  Resonance <InfoTip text="Boosts the frequency right at the cutoff point for a classic squelchy synth bite." />
                </span>
                <span>{selectedSynth.synth.resonance.toFixed(1)} Q</span>
              </div>
              <input
                type="range"
                min={0.5}
                max={18}
                step={0.2}
                value={selectedSynth.synth.resonance}
                onChange={(e) =>
                  updateTrackSynth(selectedSynth.id, { resonance: Number(e.target.value) })
                }
              />
            </div>

            <div className="synth-param-box">
              <div className="synth-param-top">
                <span>
                  Attack <InfoTip text="How fast the note fades in: low = punchy, high = soft swell." />
                </span>
                <span>{Math.round(selectedSynth.synth.attack * 1000)} ms</span>
              </div>
              <input
                type="range"
                min={5}
                max={400}
                step={5}
                value={Math.round(selectedSynth.synth.attack * 1000)}
                onChange={(e) =>
                  updateTrackSynth(selectedSynth.id, { attack: Number(e.target.value) / 1000 })
                }
              />
            </div>

            <div className="synth-param-box">
              <div className="synth-param-top">
                <span>
                  Decay <InfoTip text="How quickly the note drops from full volume down to its sustain level." />
                </span>
                <span>{Math.round(selectedSynth.synth.decay * 1000)} ms</span>
              </div>
              <input
                type="range"
                min={40}
                max={900}
                step={10}
                value={Math.round(selectedSynth.synth.decay * 1000)}
                onChange={(e) =>
                  updateTrackSynth(selectedSynth.id, { decay: Number(e.target.value) / 1000 })
                }
              />
            </div>

            <div className="synth-param-box">
              <div className="synth-param-top">
                <span>
                  Sustain <InfoTip text="Volume level held while the note stays pressed." />
                </span>
                <span>{Math.round(selectedSynth.synth.sustain * 100)}%</span>
              </div>
              <input
                type="range"
                min={5}
                max={100}
                step={1}
                value={Math.round(selectedSynth.synth.sustain * 100)}
                onChange={(e) =>
                  updateTrackSynth(selectedSynth.id, { sustain: Number(e.target.value) / 100 })
                }
              />
            </div>

            <div className="synth-param-box">
              <div className="synth-param-top">
                <span>
                  Release <InfoTip text="How long the note's echo/tail lingers after it finishes." />
                </span>
                <span>{Math.round(selectedSynth.synth.release * 1000)} ms</span>
              </div>
              <input
                type="range"
                min={20}
                max={1000}
                step={10}
                value={Math.round(selectedSynth.synth.release * 1000)}
                onChange={(e) =>
                  updateTrackSynth(selectedSynth.id, { release: Number(e.target.value) / 1000 })
                }
              />
            </div>
          </div>
        </section>
      )}

      {/* Synth Note Picker Popover */}
      {notePopover && (
        <>
          <div className="note-popover-backdrop" onClick={() => setNotePopover(null)} />
          <div className="note-popover" style={{ left: notePopover.x, top: notePopover.y }}>
            <div className="note-popover-title">
              STEP {String(notePopover.step + 1).padStart(2, '0')} PITCH
            </div>
            <div className="note-grid">
              {SYNTH_SCALE_NOTES.map((n) => (
                <button
                  key={n.midi}
                  type="button"
                  className={`note-chip ${notePopover.currentNote === n.midi ? 'current' : ''}`}
                  onClick={() => {
                    playWalkmanClick('paint');
                    setStepNote(notePopover.trackId, notePopover.step, n.midi);
                    const tr = tracks.find((t) => t.id === notePopover.trackId);
                    if (tr) schedulerRef.current?.previewTrackNote(tr, n.midi);
                    setNotePopover(null);
                  }}
                >
                  {n.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Snapshots Drawer */}
      {drawerOpen && (
        <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)}>
          <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <h2>Snapshots · {roomId}</h2>
              <button
                type="button"
                className="hw-btn small"
                onClick={() => {
                  playWalkmanClick('soft');
                  setDrawerOpen(false);
                }}
              >
                CLOSE
              </button>
            </div>

            <form className="snap-form" onSubmit={(e) => void handleSaveSnapshot(e)}>
              <input
                className="snap-input"
                type="text"
                placeholder="Snapshot label (e.g. v2 skull beat)"
                value={snapshotName}
                onChange={(e) => setSnapshotName(e.target.value)}
                maxLength={60}
              />
              <button type="submit" className="hw-btn accent small" disabled={busySnapAction}>
                SAVE
              </button>
            </form>

            <div className="snap-list">
              {snapshots.length === 0 ? (
                <div className="snap-card-meta">
                  No snapshots saved in this room yet. Save a take to restore or fork from it later.
                </div>
              ) : (
                snapshots.map((snap) => (
                  <div key={snap.id} className="snap-card">
                    <div className="snap-card-title">{snap.name}</div>
                    <div className="snap-card-meta">
                      {snap.bpm} BPM · {snap.stepCount} steps · by {snap.createdBy} ·{' '}
                      {new Date(snap.createdAt).toLocaleTimeString()}
                    </div>
                    <div className="snap-card-actions">
                      <button
                        type="button"
                        className="hw-btn small"
                        onClick={() => void handleRestoreSnapshot(snap.id)}
                        disabled={busySnapAction}
                      >
                        RESTORE
                      </button>
                      <button
                        type="button"
                        className="hw-btn small"
                        onClick={() => void handleForkRoom(snap.id)}
                        disabled={busySnapAction}
                      >
                        FORK TO NEW ROOM
                      </button>
                      <button
                        type="button"
                        className="hw-btn small"
                        onClick={() => void handleDeleteSnapshot(snap.id)}
                      >
                        DEL
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Public Beat Gallery & Publish Drawer */}
      {galleryOpen && (
        <div className="drawer-backdrop" onClick={() => setGalleryOpen(false)}>
          <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <h2>Beat Gallery & Share</h2>
              <button
                type="button"
                className="hw-btn small"
                onClick={() => {
                  playWalkmanClick('soft');
                  setGalleryOpen(false);
                }}
              >
                CLOSE
              </button>
            </div>

            <form className="snap-form" onSubmit={(e) => void handlePublishBeat(e)}>
              <input
                className="snap-input"
                type="text"
                placeholder={
                  authUser
                    ? 'Beat title (e.g. Skull Groove 118)'
                    : 'Sign in to publish your beat'
                }
                value={publishTitle}
                onChange={(e) => setPublishTitle(e.target.value)}
                maxLength={60}
              />
              <button type="submit" className="hw-btn accent small">
                {authUser ? 'PUBLISH' : 'SIGN IN'}
              </button>
            </form>

            {publishNotice && <div className="snap-card-meta">{publishNotice}</div>}

            <div className="snap-list">
              {galleryBeats.length === 0 ? (
                <div className="snap-card-meta">
                  No beats published yet. Draw a beat or build a groove and publish it!
                </div>
              ) : (
                galleryBeats.map((beat) => (
                  <div key={beat.id} className="snap-card">
                    <div className="snap-card-title">{beat.title}</div>
                    <div className="snap-card-meta">
                      by{' '}
                      <span
                        className={
                          isCreatorUsername(beat.authorName)
                            ? 'creator-nameplate creator-text'
                            : beat.authorIsSupporter
                              ? 'supporter-nameplate supporter-text'
                              : ''
                        }
                      >
                        @{beat.authorName}
                      </span>{' '}
                      · {beat.bpm} BPM · {beat.stepCount} steps · ♥ {beat.likes}
                    </div>
                    <div className="snap-card-actions">
                      <button
                        type="button"
                        className="hw-btn small play-active"
                        onClick={() => void handleLoadPublishedBeat(beat.slug)}
                      >
                        LOAD / REMIX
                      </button>
                      <button
                        type="button"
                        className="hw-btn small"
                        onClick={() => void handleLikeBeat(beat.slug)}
                      >
                        ♥ LIKE
                      </button>
                      <button
                        type="button"
                        className="hw-btn small"
                        onClick={async () => {
                          playWalkmanClick('soft');
                          await navigator.clipboard.writeText(
                            `${window.location.origin}/?beat=${beat.slug}`,
                          );
                        }}
                      >
                        COPY URL
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Safe Sign Up / Log In Modal */}
      {authModalOpen && (
        <div className="modal-backdrop" onClick={() => setAuthModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title-row">
              <h2>{authMode === 'register' ? 'Create Producer Account' : 'Sign In'}</h2>
              <button
                type="button"
                className="hw-btn small"
                onClick={() => setAuthModalOpen(false)}
              >
                ×
              </button>
            </div>

            <div className="mode-tabs">
              <button
                type="button"
                className={`hw-btn small ${authMode === 'register' ? 'play-active' : ''}`}
                onClick={() => {
                  setAuthError(null);
                  setAuthMode('register');
                }}
              >
                SIGN UP
              </button>
              <button
                type="button"
                className={`hw-btn small ${authMode === 'login' ? 'play-active' : ''}`}
                onClick={() => {
                  setAuthError(null);
                  setAuthMode('login');
                }}
              >
                LOG IN
              </button>
            </div>

            {authNotice && <div className="snap-card-meta">{authNotice}</div>}
            {authError && <div className="auth-error">{authError}</div>}

            <form className="auth-form" onSubmit={(e) => void handleAuthSubmit(e)}>
              <div className="auth-field">
                <label htmlFor="auth-user">Username (3-20 chars, no spaces)</label>
                <input
                  id="auth-user"
                  className="snap-input"
                  type="text"
                  required
                  minLength={3}
                  maxLength={20}
                  value={authUsername}
                  onChange={(e) => setAuthUsername(e.target.value.replace(/\s+/g, ''))}
                  placeholder="beat_maker99"
                />
                {authMode === 'register' && (
                  <span className="auth-note">
                    Letters, numbers, _ or - only. No spaces, reserved names, or profanity.
                  </span>
                )}
              </div>
              <div className="auth-field">
                <label htmlFor="auth-pass">Password (8+ chars, no spaces)</label>
                <input
                  id="auth-pass"
                  className="snap-input"
                  type="password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value.replace(/\s+/g, ''))}
                  placeholder="••••••••"
                />
                {authMode === 'register' && (
                  <span className="auth-note">
                    Needs uppercase, lowercase, number, and symbol (cannot contain username).
                  </span>
                )}
              </div>
              {authMode === 'register' && (
                <label className="consent-row">
                  <input
                    type="checkbox"
                    checked={authConsent}
                    onChange={(e) => setAuthConsent(e.target.checked)}
                  />
                  <span>
                    I confirm I am 13+ (or 18+ / have parental consent in India) and agree to the{' '}
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => setLegalTab('privacy')}
                    >
                      Privacy Policy
                    </button>{' '}
                    and{' '}
                    <button
                      type="button"
                      className="inline-link-btn"
                      onClick={() => setLegalTab('terms')}
                    >
                      Terms of Service
                    </button>
                    .
                  </span>
                </label>
              )}
              <input
                type="text"
                name="website"
                className="hp-field"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                value={authHp}
                onChange={(e) => setAuthHp(e.target.value)}
              />
              {import.meta.env.VITE_TURNSTILE_SITE_KEY && <div id="turnstile-box" />}
              <button type="submit" className="hw-btn accent" disabled={authBusy}>
                {authBusy
                  ? 'WORKING...'
                  : authMode === 'register'
                    ? 'CREATE ACCOUNT'
                    : 'SIGN IN'}
              </button>
            </form>

            <div className="auth-note">
              Protected by salted scrypt hashing, HttpOnly cookies, honeypot & rate limiting.
            </div>
          </div>
        </div>
      )}

      {/* Supporters / Ko-fi Donators Wall & Themes Drawer */}
      {supportersOpen && (
        <div className="drawer-backdrop" onClick={() => setSupportersOpen(false)}>
          <aside className="drawer-panel" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-header">
              <h2>Supporters & Themes</h2>
              <button
                type="button"
                className="hw-btn small"
                onClick={() => {
                  playWalkmanClick('soft');
                  setSupportersOpen(false);
                }}
              >
                CLOSE
              </button>
            </div>

            <div className="snap-card">
              <div className="snap-card-title">Support LoopRoom on Ko-fi</div>
              <div className="snap-card-meta">
                Any Ko-fi donation removes ads and unlocks all hardware themes. Put{' '}
                <strong>@{authUser?.username ?? 'your_username'}</strong> in your Ko-fi message to
                auto-unlock!
              </div>
              <div className="snap-card-actions">
                <a
                  className="hw-btn accent small"
                  href={import.meta.env.VITE_KOFI_URL || 'https://ko-fi.com'}
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: 'none' }}
                >
                  DONATE ON KO-FI ↗
                </a>
              </div>
            </div>

            <div className="snap-card">
              <div className="snap-card-title">
                Hardware Themes {authUser?.isSupporter ? '(UNLOCKED)' : '🔒 SUPPORTERS ONLY'}
              </div>
              <div className="theme-grid">
                {(
                  [
                    { id: 'tape', label: 'TAPE DECK (DEFAULT)' },
                    { id: 'gameboy', label: 'GAMEBOY OLIVE' },
                    { id: 'charcoal', label: 'TR-808 CHARCOAL' },
                    { id: 'brass', label: 'MATTE BRASS' },
                  ] as const
                ).map((t) => {
                  const locked = t.id !== 'tape' && !authUser?.isSupporter;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`hw-btn small ${theme === t.id ? 'play-active' : ''}`}
                      disabled={locked}
                      onClick={() => {
                        playWalkmanClick('clunk');
                        setTheme(t.id);
                      }}
                    >
                      {t.label} {locked ? '🔒' : ''}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="drawer-header" style={{ paddingTop: 4 }}>
              <h2>Donators Wall</h2>
            </div>

            <div className="snap-list">
              {donations.length === 0 ? (
                <div className="snap-card-meta">
                  No Ko-fi donations recorded yet. Be the first supporter on the wall!
                </div>
              ) : (
                donations.map((d) => (
                  <div key={d.id} className="snap-card">
                    <div className="snap-card-title">
                      <span
                        className={
                          isCreatorUsername(d.username)
                            ? 'creator-nameplate creator-text'
                            : 'supporter-nameplate supporter-text'
                        }
                      >
                        @{d.username}
                      </span>{' '}
                      · {d.currency} {d.amount.toFixed(2)}
                    </div>
                    {d.message && <div className="snap-card-meta">"{d.message}"</div>}
                    <div className="snap-card-meta">
                      {new Date(d.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Aternos-Style 10s Unskippable Adblock Modal */}
      {adblockModalOpen && !authUser?.isSupporter && (
        <div className="modal-backdrop">
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title-row">
              <h2>Adblocker Detected</h2>
            </div>
            <div className="snap-card-meta" style={{ fontSize: 12, color: 'var(--ink)' }}>
              LoopRoom is free to jam with zero downloads. Ads help pay for the multiplayer servers.
              Please wait <strong>{adblockCountdown}s</strong> or donate on Ko-fi to remove ads
              forever and unlock custom hardware themes!
            </div>
            <div className="adblock-progress-track">
              <div
                className="adblock-progress-fill"
                style={{ width: `${((10 - adblockCountdown) / 10) * 100}%` }}
              />
            </div>
            <div className="snap-card-actions" style={{ justifyContent: 'space-between' }}>
              <button
                type="button"
                className="hw-btn accent small"
                onClick={() => {
                  playWalkmanClick('soft');
                  setSupportersOpen(true);
                }}
              >
                ♥ DONATE TO REMOVE ADS
              </button>
              <button
                type="button"
                className="hw-btn play-active small"
                disabled={adblockCountdown > 0}
                onClick={() => {
                  playWalkmanClick('clunk');
                  sessionStorage.setItem('looproom:adblock_ack', '1');
                  setAdblockModalOpen(false);
                }}
              >
                {adblockCountdown > 0
                  ? `CONTINUE IN ${adblockCountdown}S`
                  : 'CONTINUE TO LOOPROOM'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ad / Supporter Footer Slot (Hidden for Supporters) */}
      {!authUser?.isSupporter && (
        <footer className="ad-slot-bar">
          <span>
            AD SLOT · LoopRoom is free to jam. Supporters see zero ads & unlock custom hardware themes.
          </span>
          <button
            type="button"
            className="hw-btn small accent"
            onClick={() => {
              playWalkmanClick('soft');
              setSupportersOpen(true);
            }}
          >
            REMOVE ADS VIA KO-FI
          </button>
        </footer>
      )}

      {/* Cookie Consent Bar */}
      {cookieChoice === null && (
        <div className="cookie-bar" role="region" aria-label="Cookie preferences">
          <span>
            We use an essential session cookie for login. Optional ad cookies only run if accepted.{' '}
            <button
              type="button"
              className="inline-link-btn"
              onClick={() => setLegalTab('cookies')}
            >
              Cookie Policy
            </button>
          </span>
          <div className="mode-tabs">
            <button
              type="button"
              className="hw-btn small"
              onClick={() => {
                playWalkmanClick('soft');
                localStorage.setItem('looproom:cookies', 'essential');
                setCookieChoice('essential');
              }}
            >
              ESSENTIAL ONLY
            </button>
            <button
              type="button"
              className="hw-btn small play-active"
              onClick={() => {
                playWalkmanClick('soft');
                localStorage.setItem('looproom:cookies', 'all');
                setCookieChoice('all');
              }}
            >
              ACCEPT ALL
            </button>
          </div>
        </div>
      )}

      {/* Legal Footer (US & India Compliance) */}
      <footer className="legal-footer">
        <span>LOOPROOM · US (COPPA / DMCA / ADA) &amp; India (DPDP Act 2023 / IT Rules 2021)</span>
        <div className="legal-footer-links">
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('privacy')}>
            Privacy Policy
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('terms')}>
            Terms of Service
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('dmca')}>
            DMCA &amp; Grievance Officer
          </button>
          <button type="button" className="inline-link-btn" onClick={() => setLegalTab('cookies')}>
            Cookies &amp; Accessibility
          </button>
        </div>
      </footer>

      {/* Account Settings & Delete Account Modal */}
      {accountModalOpen && authUser && (
        <div className="modal-backdrop" onClick={() => setAccountModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-title-row">
              <h2>Account · @{authUser.username}</h2>
              <button
                type="button"
                className="hw-btn small"
                onClick={() => setAccountModalOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="snap-card-meta">
              Status: {authUser.isSupporter ? 'Supporter (Ad-free + All Themes)' : 'Standard'}
            </div>
            <button type="button" className="hw-btn" onClick={() => void handleLogout()}>
              SIGN OUT
            </button>
            <div className="export-divider" />
            <form className="auth-form" onSubmit={(e) => void handleDeleteAccount(e)}>
              <div className="snap-card-title" style={{ color: 'var(--led-red)' }}>
                Delete Account (Right to Erasure)
              </div>
              <div className="auth-note">
                Permanently deletes your account, active sessions, and all beats you published.
              </div>
              {deleteError && <div className="auth-error">{deleteError}</div>}
              <div className="auth-field">
                <label htmlFor="del-pass">Confirm Password</label>
                <input
                  id="del-pass"
                  className="snap-input"
                  type="password"
                  required
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Enter your password to confirm"
                />
              </div>
              <button type="submit" className="hw-btn accent" disabled={deleteBusy}>
                {deleteBusy ? 'DELETING...' : 'PERMANENTLY DELETE ACCOUNT'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Legal Documents Modal */}
      {legalTab && (
        <LegalModal
          activeTab={legalTab}
          onChangeTab={(t) => setLegalTab(t)}
          onClose={() => setLegalTab(null)}
        />
      )}

      {/* Mobile Portrait Rotate-to-Landscape Prompt */}
      {!rotateDismissed && (
        <div className="rotate-overlay" role="dialog" aria-label="Rotate phone to landscape">
          <div className="rotate-card">
            <h2 style={{ margin: 0, fontSize: 15 }}>ROTATE PHONE HORIZONTAL</h2>
            <div className="snap-card-meta" style={{ fontSize: 12, color: 'var(--ink)' }}>
              Turn your phone sideways (landscape) to fit the entire LoopRoom sequencer &amp; Draw
              Beat studio on one screen.
            </div>
            <button
              type="button"
              className="hw-btn accent"
              onClick={async () => {
                try {
                  await document.documentElement.requestFullscreen();
                  const orient = screen.orientation as unknown as {
                    lock?: (mode: string) => Promise<void>;
                  };
                  await orient?.lock?.('landscape');
                } catch {
                  // Browser may disallow orientation lock without fullscreen support
                }
                setRotateDismissed(true);
              }}
            >
              FULLSCREEN LANDSCAPE
            </button>
            <button
              type="button"
              className="hw-btn small"
              onClick={() => setRotateDismissed(true)}
            >
              CONTINUE IN PORTRAIT
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
