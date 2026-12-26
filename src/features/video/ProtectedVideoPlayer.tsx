import * as ScreenOrientation from 'expo-screen-orientation';
import { VideoView, createVideoPlayer, type VideoPlayer, type VideoSource } from 'expo-video';
import * as React from 'react';
import { AppState, Pressable, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, IconButton } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/ErrorState';
import { Icon } from '@/components/ui/Icon';
import { Spinner } from '@/components/ui/Spinner';
import { Text } from '@/components/ui/Text';
import {
  PLAYER_ROTATION_HOT_SWAP,
  RESUME_IGNORE_TAIL_SECONDS,
  RESUME_PROMPT_MIN_SECONDS,
  SCREEN_CAPTURE_PROTECTION_ENABLED,
} from '@/constants';
import { useProtectedScreen } from '@/hooks/use-content-protection';
import { useNetwork } from '@/hooks/use-network';
import { useTranslation } from '@/hooks/use-translation';
import { createLogger } from '@/services/logger';
import { usePlayerStore, type QualityLevel } from '@/store/player-store';
import type { CompletionRule } from '@/types/domain';
import { formatTimecode } from '@/utils/format';
import { SecureContentView, capabilities } from '@modules/content-protection';

import { PlayerControls } from './components/PlayerControls';
import { PlayerDock } from './components/PlayerDock';
import { PlayerFrame } from './components/PlayerFrame';
import { PlayerHeader } from './components/PlayerHeader';
import { PlayerSettingsSheet, type SettingsPanel } from './components/PlayerSettingsSheet';
import { Watermark } from './components/Watermark';
import { aspectFromTrack, isImmersive, surfaceFor } from './layout';
import {
  PlayerRetirement,
  afterNextFrames,
  applyRate,
  nextPlayIntent,
  safeRemove,
  safely,
  seekTo,
  startHotSwap,
} from './playerLifecycle';
import { buildPlayerSource } from './source';
import { usePlayAllowance } from './usePlayAllowance';
import { usePlaybackTicket } from './usePlaybackTicket';
import { usePlayerControls } from './usePlayerControls';
import { useWatchProgress } from './useWatchProgress';

const log = createLogger('player');

export interface ProtectedVideoPlayerProps {
  videoId: string;
  /** Ladder the asset was packaged at, from VideoRef.availableQualities. */
  lessonQualities?: string[];
  lessonId: string;
  courseId: string;
  title: string;
  subtitle?: string;
  completionRule?: CompletionRule;
  onClose: () => void;
  onCompleted?: () => void;
  onEnded?: () => void;
}

/**
 * Protected HLS player.
 *
 * Security posture, top to bottom:
 *
 *  1. **No source until authorized.** The component renders a spinner, not a
 *     player, until the backend issues a ticket. There is no code path that
 *     produces a playable URL without one.
 *  2. **Secure surface.** The video output is parented inside
 *     `SecureContentView` — FLAG_SECURE-backed on Android, the capture-
 *     excluded UITextField canvas on iOS. If the platform can't provide one,
 *     `capabilities.supportsSecureSurface` is false and playback is refused
 *     outright rather than degraded.
 *  3. **Live threat response.** A screenshot pauses playback; a recording or
 *     a mirrored display pauses it and raises the privacy shield until the
 *     capture stops.
 *  4. **Watermark above everything.** Rendered after the controls, at the
 *     highest z-index inside the surface.
 *  5. **No PiP, no background audio, no download.** PiP would move protected
 *     frames into a window outside the secure surface; background audio would
 *     keep the stream alive with no watermark on screen.
 *  6. **Ticket rotation.** Handled by usePlaybackTicket; absorbed by a
 *     primed standby player (hot swap) with the in-place swap as fallback,
 *     preserving position. Replaced players are released only after React
 *     has committed the switch (playerLifecycle.ts).
 */
export function ProtectedVideoPlayer({
  videoId,
  lessonQualities,
  lessonId,
  courseId,
  title,
  subtitle,
  completionRule,
  onClose,
  onCompleted,
  onEnded,
}: ProtectedVideoPlayerProps) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const network = useNetwork();

  const rate = usePlayerStore((s) => s.rate);
  const preferredQuality = usePlayerStore((s) => s.preferredQuality);
  const dataSaver = usePlayerStore((s) => s.dataSaver);
  const isFullscreen = usePlayerStore((s) => s.isFullscreen);
  const setFullscreen = usePlayerStore((s) => s.setFullscreen);
  const setActiveQualityLabel = usePlayerStore((s) => s.setActiveQualityLabel);
  const activeQualityLabel = usePlayerStore((s) => s.activeQualityLabel);
  const resetSession = usePlayerStore((s) => s.resetSession);

  const [settingsPanel, setSettingsPanel] = React.useState<SettingsPanel | null>(null);
  /**
   * The picture's aspect ratio, from the track the player actually loaded.
   * Null until known (16:9 is assumed meanwhile). Lets the portrait band take
   * the source's shape instead of forcing 16:9 bars onto a 4:3 recording.
   */
  const [videoAspect, setVideoAspect] = React.useState<number | null>(null);
  const [playing, setPlaying] = React.useState(false);
  const [buffering, setBuffering] = React.useState(true);
  const [muted, setMuted] = React.useState(false);
  const [position, setPosition] = React.useState(0);
  const [duration, setDuration] = React.useState(0);
  const [activeCaption, setActiveCaption] = React.useState<string | null>(null);
  const [resumePrompt, setResumePrompt] = React.useState<number | null>(null);
  const [reloadKey, setReloadKey] = React.useState(0);

  const [scrubbing, setScrubbing] = React.useState(false);
  const [dismissedWarning, setDismissedWarning] = React.useState<string | null>(null);
  const lastPositionRef = React.useRef(0);
  const wasPlayingRef = React.useRef(false);
  /** Paused by us because a second display is connected, not by the student. */
  const pausedByDisplayRef = React.useRef(false);
  /** Mirror of the `playing` state, readable inside listeners without a re-subscribe. */
  const playingRef = React.useRef(false);
  const [resumeDecided, setResumeDecided] = React.useState(false);

  // ---- authorization ----------------------------------------------------

  const surfaceUnavailable = !capabilities.supportsSecureSurface;

  const ticketState = usePlaybackTicket(videoId, { enabled: !surfaceUnavailable });
  const { ticket, phase, error, reload: reissue, reportPosition } = ticketState;

  // A reload is the student asking to watch again: the fresh grant's source
  // starts playing, instead of landing paused on the carried position because
  // the player had been paused by the expiry screen.
  const reload = React.useCallback(() => {
    wasPlayingRef.current = true;
    setDismissedWarning(null);
    reissue();
  }, [reissue]);

  // Plays remaining, for the warning below. Read once the grant is live, so a
  // student who cannot play the video at all is not told how many plays they
  // have left of something they cannot watch.
  const allowance = usePlayAllowance(videoId, phase === 'ready');

  const progress = useWatchProgress(
    lessonId,
    courseId,
    completionRule,
    reportPosition
  );

  // ---- protection -------------------------------------------------------

  const { blockReason } = useProtectedScreen({
    videoId,
    courseId,
    lessonId,
    onThreat: (threat, state) => {
      if (threat === 'SCREENSHOT' || threat === 'RECORDING_STARTED') {
        log.warn('capture threat during playback', { threat, lessonId });
        // A real capture attempt: the student presses play again themselves.
        pausedByDisplayRef.current = false;
        playerRef.current?.pause();
        setPlaying(false);
      }
      if (threat !== 'EXTERNAL_DISPLAY') return;
      // The picture is replaced by the message below for as long as a second
      // display is connected, so the sound must stop with it. Some phones open
      // one for a moment by themselves; when it goes, the lesson carries on.
      if (state.externalDisplay) {
        if (!wasPlayingRef.current) return;
        pausedByDisplayRef.current = true;
        playerRef.current?.pause();
        setPlaying(false);
      } else if (pausedByDisplayRef.current) {
        pausedByDisplayRef.current = false;
        // Never into the background: the student is not looking at it.
        if (state.recording || AppState.currentState !== 'active') return;
        // The intent first: the player's own event comes later, and a display
        // connected again before it must still find a lesson to pause.
        wasPlayingRef.current = true;
        safely(() => playerRef.current?.play(), undefined);
      }
    },
  });

  // ---- source ------------------------------------------------------------
  //
  // What the native player is handed is decided by `buildPlayerSource`
  // (./source.ts, unit-tested): the independent mobile HLS pipeline gets our
  // per-ticket manifest with the server-enforced quality ceiling, a Gumlet
  // DRM ticket is used exactly as issued. The quality ceiling is a *backend*
  // operation - it prunes the ladder and re-signs - so a data-saver cap cannot
  // be bypassed by editing a local playlist.
  //
  // `reloadKey` is a deliberate dependency: bumping it rebuilds an identical
  // source object, which makes the effect below hand it to the player again
  // (the "reload" action after a failure re-fetches the manifest).
  const effectiveQuality: QualityLevel =
    dataSaver && network.metered && preferredQuality === 'auto' ? '480p' : preferredQuality;

  const source = React.useMemo<VideoSource | null>(() => {
    if (!ticket) return null;

    return buildPlayerSource(ticket, {
      quality: effectiveQuality,
      metadata: { title, artist: subtitle },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, effectiveQuality, reloadKey]);

  /**
   * What, besides the ticket, the current source was built from. A new source
   * with the SAME context is a ticket rotation (same media, re-signed URLs):
   * the only change that can be absorbed by a standby player, below. A
   * quality change or a reload goes through the in-place replace instead.
   */
  const swapContext = React.useMemo(
    () => ({
      quality: effectiveQuality,
      reloadKey,
      drm: ticket?.drm.scheme ?? 'none',
    }),
    [effectiveQuality, reloadKey, ticket?.drm.scheme]
  );
  const loadedContextRef = React.useRef<typeof swapContext | null>(null);

  // ONE native player for the whole lesson. `useVideoPlayer` keys the player
  // on its source argument (JSON-compared) and rebuilds it on any change, and
  // the source changes on every ticket rotation. Rebuilding meant a new
  // decoder, an empty buffer and a restart from 0:00 paused, every few minutes
  // of a long lecture - and on a slow device the rebuild took longer than the
  // interval between rotations, so playback never got going at all. The
  // player is therefore created once with no source, and every source,
  // including the first, is loaded into it with `replaceAsync` below.
  //
  // The player is created by hand (not `useVideoPlayer`) because a ticket
  // rotation is absorbed by a SECOND player: the rotated manifest is loaded and
  // buffered in a standby while the current player keeps playing, and the view
  // is switched to the standby once it has the next seconds in its buffer.
  // The 1-3 s re-buffer of an in-place `replaceAsync` (playlists, key, first
  // segment fetched while the picture is frozen) therefore happens off-screen.
  const configurePlayer = React.useCallback((p: VideoPlayer) => {
    p.timeUpdateEventInterval = 1;
    applyRate(p, usePlayerStore.getState().rate);
    p.staysActiveInBackground = false;
    p.showNowPlayingNotification = false;
    // iOS: no AirPlay video routing. AVPlayer allows it by default, and a
    // routed (not mirrored) stream leaves the device without tripping the
    // capture detection - and without the watermark, which is an overlay.
    p.allowsExternalPlayback = false;
    p.audioMixingMode = 'doNotMix';
    p.loop = false;
  }, []);

  const [player, setPlayer] = React.useState<VideoPlayer>(() => {
    const p = createVideoPlayer(null);
    configurePlayer(p);
    return p;
  });

  const playerRef = React.useRef(player);
  React.useLayoutEffect(() => {
    playerRef.current = player;
  }, [player]);
  /** A standby being primed for a rotation, so it can be released on unmount or cancel. */
  const standbyRef = React.useRef<VideoPlayer | null>(null);
  /**
   * Players replaced by a rotation wait here until React has committed the
   * render that no longer uses them - never on a timer. See playerLifecycle.ts
   * for the use-after-release this prevents. The unmount release is declared
   * after the listener effect below, so subscriptions are removed first.
   */
  const [retirement] = React.useState(
    () => new PlayerRetirement<VideoPlayer>(afterNextFrames, log)
  );

  // A denied, terminated or expired grant replaces the video surface with an
  // error screen, but the native player outlives the surface: without an
  // explicit pause the audio (and the decode) carried on behind the message.
  React.useEffect(() => {
    if (phase === 'denied' || phase === 'terminated' || phase === 'expired') {
      try {
        playerRef.current?.pause();
      } catch {
        // The player may already be released; nothing left to stop.
      }
    }
  }, [phase]);

  // ---- continuity across source swaps -------------------------------------
  //
  // The source changes on every ticket rotation (the backend re-signs the
  // manifest a little before expiry), on a quality change and on a reload.
  // Loading a new source resets the native player to 0:00, paused, so the
  // position and play state are captured right before the swap and re-applied
  // once the new source reports `readyToPlay`. The same media is behind every
  // rotated manifest, so the seek lands on the same frame.
  const mutedRef = React.useRef(false);
  const pendingRestoreRef = React.useRef<{
    position: number;
    play: boolean;
    /** Swap time; a restore still pending long after it is applied blind. */
    since: number;
    /** From the last visit, not from this one: never lands at the very end. */
    saved?: boolean;
  } | null>(null);
  const loadedSourceRef = React.useRef<VideoSource | null>(null);
  /** The source whose ending was already reported: a lesson ends once. */
  const endedSourceRef = React.useRef<VideoSource | null>(null);
  const onEndedRef = React.useRef(onEnded);
  React.useLayoutEffect(() => {
    onEndedRef.current = onEnded;
  }, [onEnded]);
  /** After a restore seek, early `timeUpdate`s still report the old 0:00. */
  const settleRef = React.useRef<{ position: number; until: number } | null>(null);

  const [playerFailed, setPlayerFailed] = React.useState(false);

  /**
   * Puts the new source where the old one was. Called from whichever signal
   * arrives first - `replaceAsync` resolving on an already-ready player,
   * `statusChange: readyToPlay`, the first `timeUpdate` of the new source, or
   * the safety timer. A rotation that happened while the app was in the
   * background, for instance, produced no `readyToPlay` on return, and the
   * restore stayed pending: the UI froze on the old position while the
   * student's "play" went to a player it no longer described.
   */
  const applyRestore = React.useCallback(() => {
    const restore = pendingRestoreRef.current;
    const p = playerRef.current;
    if (!restore || !p) return;
    pendingRestoreRef.current = null;
    // A position saved at the end of a very short lesson would end it again at
    // once (`playToEnd` closes the screen), so that one starts over.
    const atEnd =
      restore.saved &&
      restore.position >= safely(() => p.duration || 0, 0) - RESUME_IGNORE_TAIL_SECONDS;
    const target = atEnd ? 0 : restore.position;
    settleRef.current = { position: target, until: Date.now() + 4_000 };
    try {
      seekTo(p, target);
      if (restore.play) p.play();
    } catch (e) {
      log.warn('restore after source swap failed', { e: String((e as Error)?.message ?? e) });
    }
  }, []);

  /**
   * Rotation without a visible stall. The rotated manifest is loaded into a
   * standby player that plays MUTED and off-screen from the current position
   * until it has buffered a little past it; the view then switches to the
   * standby at the live position. Anything that goes wrong (load error,
   * nothing buffered within the timeout) falls back to the in-place replace.
   *
   * The replaced player is RETIRED, not released: paused and muted at once,
   * and released by the effect after the listener effect, once React has
   * committed the switch. A release on a fixed timer raced that commit and
   * crashed the player (ERR_USING_RELEASED_SHARED_OBJECT; see
   * playerLifecycle.ts). Returns a cancel function; a cancel never falls back.
   */
  const hotSwap = React.useCallback(
    (next: VideoSource, onFallback: () => void): (() => void) => {
      const old = playerRef.current;
      return startHotSwap<VideoPlayer>({
        old,
        create: () => {
          const standby = createVideoPlayer(next);
          standbyRef.current = standby;
          return standby;
        },
        configure: configurePlayer,
        wantsPlaying: () => wasPlayingRef.current,
        muted: () => mutedRef.current,
        onSwitch: (standby, { position }) => {
          if (standbyRef.current === standby) standbyRef.current = null;
          settleRef.current = { position, until: Date.now() + 4_000 };
          retirement.retire(old);
          playerRef.current = standby;
          setPlayer(standby);
        },
        onFallback: () => onFallback(),
        discard: (standby) => {
          if (standbyRef.current === standby) standbyRef.current = null;
          retirement.releaseOnce(standby);
        },
        log,
      });
    },
    [configurePlayer, retirement]
  );

  React.useEffect(() => {
    if (!player || !source || source === loadedSourceRef.current) return;
    const isSwap = loadedSourceRef.current !== null;
    const savedStart = ticket?.resumePositionSeconds ?? 0;
    loadedSourceRef.current = source;

    const previousContext = loadedContextRef.current;
    loadedContextRef.current = swapContext;
    const isRotation =
      isSwap &&
      previousContext !== null &&
      previousContext.quality === swapContext.quality &&
      previousContext.reloadKey === swapContext.reloadKey &&
      previousContext.drm === 'none' &&
      swapContext.drm === 'none';

    if (
      PLAYER_ROTATION_HOT_SWAP &&
      isRotation &&
      player.status === 'readyToPlay' &&
      !pendingRestoreRef.current
    ) {
      let fellBack = false;
      let fallbackPoll: ReturnType<typeof setInterval> | null = null;
      const cancel = hotSwap(source, () => {
        // Same path as before this existed: load in place and restore.
        fellBack = true;
        pendingRestoreRef.current = {
          position: lastPositionRef.current,
          play: wasPlayingRef.current,
          since: Date.now(),
        };
        // The same safety net as the in-place path below: a paused player
        // gets no timeUpdate, and a readyToPlay missed on a busy device left
        // the lesson at 0:00 (emulator, 2026-11-12). Only a READY player is
        // restored.
        let polls = 0;
        fallbackPoll = setInterval(() => {
          if (!pendingRestoreRef.current || polls++ > 30) {
            if (fallbackPoll) clearInterval(fallbackPoll);
            fallbackPoll = null;
            return;
          }
          if (safely(() => player.status, 'idle') === 'readyToPlay') applyRestore();
        }, 1_000);
        void player
          .replaceAsync(source)
          .then(() => {
            player.muted = mutedRef.current;
            if (player.status === 'readyToPlay') applyRestore();
          })
          .catch((e: unknown) => {
            log.error('source load failed', { e: String((e as Error)?.message ?? e) });
            setPlayerFailed(true);
          });
      });
      return () => {
        if (fallbackPoll) clearInterval(fallbackPoll);
        if (!fellBack) cancel();
      };
    }

    if (isSwap) {
      // A swap that lands while an earlier one is still loading must not read
      // the half-loaded player's 0:00 as the position to go back to.
      const carried = pendingRestoreRef.current;
      const position = carried ? carried.position : lastPositionRef.current;
      const play = carried ? carried.play : wasPlayingRef.current;
      pendingRestoreRef.current =
        position > 0 || play ? { position, play, since: Date.now() } : null;
    } else if (savedStart > 0 && savedStart <= RESUME_PROMPT_MIN_SECONDS) {
      // Too early to ask about (see "resume" below): continue there silently.
      // Through the restore, because a seek handed to a player that is still
      // loading is dropped.
      pendingRestoreRef.current = {
        position: savedStart,
        play: false,
        since: Date.now(),
        saved: true,
      };
    }

    let cancelled = false;
    // Safety net: a `readyToPlay` that was emitted while the app was in the
    // background never reaches the listener, so the player is also polled.
    // Only a READY player is restored - a seek handed to a player that is still
    // loading is dropped, and the lesson then really does restart at 0:00.
    let polls = 0;
    const poll = setInterval(() => {
      if (cancelled || !pendingRestoreRef.current || polls++ > 30) {
        clearInterval(poll);
        return;
      }
      if (player.status === 'readyToPlay') applyRestore();
    }, 1_000);

    void player
      .replaceAsync(source)
      .then(() => {
        if (cancelled) return;
        player.muted = mutedRef.current;
        // Android resolves once the source is set, before `readyToPlay`; the
        // status listener applies the restore then. If the player is already
        // ready here (iOS loads before resolving), apply it now.
        if (player.status === 'readyToPlay') applyRestore();
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        log.error('source load failed', { e: String((e as Error)?.message ?? e) });
        setPlayerFailed(true);
      });
    return () => {
      cancelled = true;
      clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player, source, applyRestore, hotSwap]);

  // ---- player events -----------------------------------------------------

  React.useEffect(() => {
    if (!player) return;

    // This player's status as its own events report it. A rebuffer arrives as
    // statusChange(loading) and THEN playingChange(false) (Media3 queues the
    // state change first), so the play intent is judged against this, not
    // against `player.status` read later: on a busy JS thread the event is
    // handled after the player has already recovered, and the stall then read
    // as the student pausing (emulator, 2026-11-12: a hand-over carried that
    // "pause" to the new player).
    let lastStatus = safely(() => player.status as string, 'idle');

    const subs = [
      player.addListener('playingChange', ({ isPlaying }) => {
        // A late event from a replaced (retired) player must not drive the UI.
        if (playerRef.current !== player) return;
        // A rebuffer also reports isPlaying=false; it is not the student pausing.
        wasPlayingRef.current = nextPlayIntent(wasPlayingRef.current, isPlaying, lastStatus);
        playingRef.current = isPlaying;
        setPlaying(isPlaying);
      }),

      player.addListener('statusChange', ({ status, error: playerError }) => {
        lastStatus = status;
        // A late event from a replaced (retired) player must not drive the UI.
        if (playerRef.current !== player) return;
        setBuffering(status === 'loading');
        if (status === 'error') {
          // e.g. the CDN refused an expired/revoked manifest, or the stream
          // could not be decoded. Surface it instead of an endless spinner.
          log.error('player error', { e: String(playerError?.message) });
          setPlayerFailed(true);
        }
        if (status === 'readyToPlay') {
          setPlayerFailed(false);
          // Every source of this screen is the same lesson, so a length once
          // known stays. While a renewed source loads the player has none (0,
          // or Android's huge negative "unset"), and taking that shrank the
          // seek bar to one second: a tap in its middle restarted the lesson.
          const length = player.duration;
          if (length > 0) setDuration(length);
          setActiveQualityLabel(
            preferredQuality === 'auto' ? null : preferredQuality
          );
          applyRestore();
        }
      }),

      player.addListener('timeUpdate', ({ currentTime }) => {
        // A late event from a replaced (retired) player must not drive the UI.
        if (playerRef.current !== player) return;
        if (pendingRestoreRef.current) {
          // Ticks from the new source before it is ready are the old 0:00;
          // once it reports ready, put it in place here even if the status
          // event itself was missed.
          if (player.status === 'readyToPlay') applyRestore();
          return;
        }
        const settle = settleRef.current;
        if (settle) {
          // The seek is in flight: ignore the old-source 0:00 that precedes
          // it, for a few seconds at most.
          if (Date.now() < settle.until && currentTime < settle.position - 1.5) return;
          settleRef.current = null;
        }
        lastPositionRef.current = currentTime;
        setPosition(currentTime);
        progress.onTick(currentTime, player.duration || 0);
        // Re-sync the transport state from the player itself. Across an
        // in-place source swap Android reports `playingChange: false` when the
        // old source stops but not always `true` when the new one resumes, and
        // the dock then showed a play icon over a playing video.
        const isPlaying = player.playing;
        if (isPlaying !== playingRef.current) {
          playingRef.current = isPlaying;
          // Playing is unambiguous; "not playing" read here may be a stall the
          // events have not reported yet, so the intent is never lowered here.
          if (isPlaying) wasPlayingRef.current = true;
          setPlaying(isPlaying);
        }
        if (isPlaying && player.status === 'readyToPlay') setBuffering(false);
      }),

      // The picture's real shape, once a track is playing. Clamped to the
      // range of anything a lecture could be (square to ultra-wide); a bogus
      // size from a half-loaded track must not collapse the band.
      player.addListener('videoTrackChange', ({ videoTrack }) => {
        // A late event from a replaced (retired) player must not drive the UI.
        if (playerRef.current !== player) return;
        const aspect = aspectFromTrack(videoTrack?.size);
        if (aspect !== null) setVideoAspect(aspect);
      }),

      player.addListener('playToEnd', () => {
        // A late event from a replaced (retired) player must not drive the UI.
        if (playerRef.current !== player) return;
        // `useVideoPlayer` is called before the ticket exists, so for the first
        // moments of every lesson there is a native player with NO source.
        // expo-video reports that empty timeline as already played to its end,
        // and taking it at face value here closed the screen (or autoplayed the
        // next video) about 250ms after opening it — the lesson never played.
        // A real ending always has a source and a known duration. The source
        // is read from the ref: this listener is subscribed before the first
        // ticket arrives, so the `source` it closes over is null, and judging
        // by that discarded the real ending as well.
        const ended = loadedSourceRef.current;
        if (!ended || ended === endedSourceRef.current || (player.duration || 0) <= 0) return;
        endedSourceRef.current = ended;
        setPlaying(false);
        void progress.flush(player.duration || 0);
        onEndedRef.current?.();
      }),
    ];

    return () => subs.forEach(safeRemove);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player, preferredQuality]);

  // Release replaced players only now. This effect runs after the listener
  // effect of the same commit, so the old player's subscriptions are already
  // gone and the view has been rendered with the new player; the release
  // itself waits a frame for the native view to re-attach.
  React.useEffect(() => {
    retirement.flushRetired(player);
  }, [player, retirement]);

  // Unmount. Declared after the listener effect so React removes every
  // subscription first; then each player is released exactly once.
  React.useEffect(
    () => () => {
      retirement.releaseAll(playerRef.current, standbyRef.current);
      standbyRef.current = null;
    },
    [retirement]
  );

  // Keep playback rate in sync with the persisted preference.
  React.useEffect(() => {
    if (!player) return;
    applyRate(player, rate);
  }, [player, rate]);

  // ---- resume ------------------------------------------------------------

  // Decided once, from the first grant of this screen: a rotated ticket carries
  // a newer saved position, which is not a reason to ask again. Adjusted while
  // rendering rather than in an effect, so the prompt is there in the first
  // frame the player is.
  if (ticket && !resumeDecided) {
    setResumeDecided(true);
    // Far enough in to be worth asking about - never auto-jump, because
    // silently skipping content the student wanted to rewatch is worse than one
    // extra tap. The duration is not known yet; `acceptResume` starts a lesson
    // that was already watched to its end over again.
    if (ticket.resumePositionSeconds > RESUME_PROMPT_MIN_SECONDS) {
      setResumePrompt(ticket.resumePositionSeconds);
    }
  }

  const acceptResume = () => {
    const p = playerRef.current;
    if (resumePrompt !== null && p) {
      // The prompt is decided before the duration is known; by the time it is
      // accepted it may be, and a saved position at the very end means the
      // lesson was finished: "resume" there would end it again at once.
      const atEnd =
        duration > 0 && resumePrompt >= duration - RESUME_IGNORE_TAIL_SECONDS;
      safely(() => {
        seekTo(p, atEnd ? 0 : resumePrompt);
      }, undefined);
    }
    setResumePrompt(null);
    safely(() => p?.play(), undefined);
  };

  const declineResume = () => {
    setResumePrompt(null);
    const p = playerRef.current;
    safely(() => {
      if (p) seekTo(p, 0);
      p?.play();
    }, undefined);
  };

  // ---- completion --------------------------------------------------------

  const notifiedCompletion = React.useRef(false);
  React.useEffect(() => {
    if (progress.reachedCompletion && !notifiedCompletion.current) {
      notifiedCompletion.current = true;
      onCompleted?.();
    }
  }, [progress.reachedCompletion, onCompleted]);

  // ---- controls auto-hide -------------------------------------------------

  const closeSettings = React.useCallback(() => setSettingsPanel(null), []);
  const controls = usePlayerControls(playing, settingsPanel !== null, scrubbing);
  const bumpControls = controls.reveal;

  // ---- orientation --------------------------------------------------------

  const orientationPending = React.useRef(false);
  const mounted = React.useRef(true);
  React.useEffect(
    () => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        void ScreenOrientation.unlockAsync().catch(() => undefined);
        resetSession();
      };
    },
    [resetSession]
  );

  const toggleFullscreen = async () => {
    if (orientationPending.current) return;
    orientationPending.current = true;
    const next = !(isFullscreen || width > height);
    // The orientation lock is best effort. iPadOS refuses it in Split View,
    // Slide Over and Stage Manager (and on a Mac), where the window is not
    // the device's to rotate. Fullscreen there is the immersive layout
    // filling whatever window the app has, so the toggle must not depend on
    // the lock succeeding.
    try {
      await ScreenOrientation.lockAsync(
        next
          ? ScreenOrientation.OrientationLock.LANDSCAPE
          : ScreenOrientation.OrientationLock.PORTRAIT_UP
      );
    } catch {
      log.warn('Orientation lock unavailable');
    }
    try {
      if (mounted.current) setFullscreen(next);
    } finally {
      orientationPending.current = false;
    }
  };

  // ---- render gates --------------------------------------------------------

  if (surfaceUnavailable) {
    return (
      <Blocked
        title={t('security.integrityTitle')}
        body={t('security.integrityBody')}
        onClose={onClose}
      />
    );
  }

  if (blockReason === 'external-display') {
    return (
      <Blocked
        title={t('player.externalDisplayTitle')}
        body={t('player.externalDisplayBody')}
        onClose={onClose}
      />
    );
  }

  if (blockReason === 'recording') {
    return (
      <Blocked
        title={t('player.recordingDetectedTitle')}
        body={t('player.recordingDetectedBody')}
        onClose={onClose}
      />
    );
  }

  if (blockReason === 'integrity') {
    return (
      <Blocked
        title={t('security.integrityTitle')}
        body={t('security.integrityBody')}
        onClose={onClose}
      />
    );
  }

  if (phase === 'authorizing' || phase === 'idle') {
    return (
      <View className="flex-1 items-center justify-center bg-black">
        <Spinner label={t('player.authorizing')} />
      </View>
    );
  }

  if (phase === 'denied' || phase === 'terminated') {
    return (
      <View className="flex-1 justify-center bg-black">
        <ErrorState
          error={error}
          onRetry={reload}
          onSecondary={onClose}
          secondaryLabel={t('common.close')}
          onDark
        />
      </View>
    );
  }

  if (phase === 'expired') {
    // The hook reaches `expired` for four different reasons and stores the
    // one that applies — a lapsed ticket, a revoked session, an unbound
    // device, a stream still open elsewhere. Showing "your session expired"
    // for all four told a student to reload when the real answer was "this
    // video is open on another device". So the specific message wins, and the
    // lapsed-ticket copy is the fallback rather than the default.
    if (error && error.code !== 'PLAYBACK_TICKET_EXPIRED') {
      return (
        <View className="flex-1 justify-center bg-black">
          <ErrorState
            error={error}
            onRetry={() => {
              setReloadKey((k) => k + 1);
              reload();
            }}
            onSecondary={onClose}
            secondaryLabel={t('common.close')}
            onDark
          />
        </View>
      );
    }

    return (
      <Blocked
        title={t('player.ticketExpired')}
        body={t('player.ticketExpiredBody')}
        actionLabel={t('player.reload')}
        onAction={() => {
          setReloadKey((k) => k + 1);
          reload();
        }}
        onClose={onClose}
      />
    );
  }

  if (playerFailed) {
    // The one screen that really was generic, and the reason a refusal from
    // the media edge reads as "something went wrong".
    //
    // A decoder fault and a segment the gate refused arrive here identically:
    // the player reports a failure and nothing about it says whether the
    // student's session was revoked, their device unbound, or the file simply
    // will not decode. The player cannot know — but the SERVER can be asked,
    // and `reload()` does exactly that by re-issuing a ticket. So the failure
    // now re-authorizes first: if the reason is an authorization one the hook
    // moves to `denied` with the real code and the branch above renders it,
    // and only a failure that survives re-authorization is reported as a
    // playback fault.
    return (
      <Blocked
        title={t('player.playbackFailed')}
        body={t('player.playbackFailedBody')}
        actionLabel={t('player.reload')}
        onAction={() => {
          setPlayerFailed(false);
          // A fresh ticket re-signs the manifest; the position is restored by
          // the continuity logic above. It is also the only way to learn
          // whether the gate is refusing us.
          reload();
        }}
        onClose={onClose}
      />
    );
  }

  if (!ticket || !source) {
    return (
      <View className="flex-1 items-center justify-center bg-black">
        <Spinner label={t('player.preparing')} />
      </View>
    );
  }

  // The ladder actually packaged for this asset, not a hardcoded list.
  const availableQualities = lessonQualities ?? ['360p', '480p', '720p', '1080p'];

  // ---- layout ---------------------------------------------------------------
  //
  // Two layouts, chosen by what the screen is, not only by the fullscreen
  // toggle: a phone turned on its side without tapping "fullscreen" gets the
  // immersive layout too, because a portrait band plus dock in landscape is
  // a strip of picture with controls under it.
  //
  //   immersive  the picture fills the screen; chrome floats over it and
  //              auto-hides (PlayerControls `overlay`).
  //   portrait   header row → picture band → control dock. Nothing but the
  //              transport cluster and the watermark is ever drawn over the
  //              lecture, so slide text and diagrams at the edges stay visible
  //              and every control has room for a 48dp target.
  //
  // The band takes the source's own shape (16:9 until the track reports
  // otherwise) at the full screen width, capped so the dock always fits. A
  // tall source (4:3, or a portrait recording) is capped by height and
  // centred with bars at the sides. Nothing is ever cropped: lectures carry
  // text at the edges, and `contentFit="contain"` is kept for the same reason.
  const immersive = isImmersive({ width, height, fullscreen: isFullscreen });
  const { width: surfaceWidth, height: surfaceHeight } = surfaceFor({
    width,
    height,
    immersive,
    aspect: videoAspect,
  });



  // Actions go to the player on screen now (playerRef), which during a
  // rotation hand-over can be newer than the one this render closed over.
  const onPlayPause = () => {
    bumpControls();
    const p = playerRef.current;
    if (playing) {
      safely(() => p.pause(), undefined);
      void progress.flush(position);
    } else {
      safely(() => p.play(), undefined);
    }
  };
  const onSeek = (v: number) => {
    bumpControls();
    const p = playerRef.current;
    safely(() => seekTo(p, v), undefined);
  };
  const onSeekBy = (delta: number) => {
    bumpControls();
    const p = playerRef.current;
    safely(() => p.seekBy(delta), undefined);
  };
  const onToggleMute = () => {
    bumpControls();
    const next = !muted;
    setMuted(next);
    mutedRef.current = next;
    const p = playerRef.current;
    safely(() => {
      p.muted = next;
    }, undefined);
  };
  const closePlayer = () => {
    void progress.flush(position);
    onClose();
  };

  // The visual chrome stays INSIDE SecureContentView: the watermark and any
  // control drawn over the picture must be captured with the frame, so a
  // screenshot can never catch the picture with the watermark stripped off.
  const surface = (
    <SecureContentView
      enabled={SCREEN_CAPTURE_PROTECTION_ENABLED}
      style={{ width: surfaceWidth, height: surfaceHeight, backgroundColor: '#000' }}
    >
      <View onTouchStart={controls.cancel} onTouchEnd={controls.schedule} onTouchCancel={controls.schedule} style={{ width: '100%', height: '100%' }}>
        <VideoView
          player={player}
          style={{ width: '100%', height: '100%' }}
          contentFit="contain"
          nativeControls={false}
          // Both are hard-disabled: either would move protected frames
          // outside the secure surface.
          allowsPictureInPicture={false}
          fullscreenOptions={{ enable: false }}
          allowsVideoFrameAnalysis={false}
          accessible={false}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('a11y.videoPlayer')}
          onPress={controls.toggle}
          className="absolute inset-0"
        />
        <PlayerControls
          onScrubbing={setScrubbing}
          mode={immersive ? 'overlay' : 'transport'}
          insets={insets}
          playing={playing}
          buffering={buffering || phase === 'refreshing'}
          position={position}
          duration={duration || ticket.resumePositionSeconds}
          muted={muted}
          fullscreen={immersive}
          visible={controls.visible && resumePrompt === null}
          hasCaptions={ticket.captions.length > 0}
          title={title}
          subtitle={subtitle}
          onPlayPause={onPlayPause}
          onSeek={onSeek}
          onSeekBy={onSeekBy}
          onToggleMute={onToggleMute}
          onToggleFullscreen={() => void toggleFullscreen()}
          onOpenSettings={(panel) => {
            bumpControls();
            setSettingsPanel(panel);
          }}
          onClose={closePlayer}
        />

        {/* Rendered last → paints above the controls. */}
        <Watermark
          payload={ticket.watermark}
          width={surfaceWidth}
          height={surfaceHeight}
          active
        />

        {resumePrompt !== null ? (
          <View className="absolute inset-0 items-center justify-center bg-black/80 px-6">
            <Text variant="title" className="text-center text-white">
              {t('player.resumePrompt', { time: formatTimecode(resumePrompt) })}
            </Text>
            <View className="mt-4 flex-row flex-wrap justify-center gap-3">
              <Button label={t('player.resume')} onPress={acceptResume} />
              <Button
                label={t('player.startOver')}
                variant="secondary"
                onPress={declineResume}
              />
            </View>
          </View>
        ) : null}

        {network.connected === false ? (
          <View className="absolute inset-x-0 top-0 items-center bg-accent py-1">
            <Text variant="caption" className="text-accent-fg">
              {t('network.offlineBanner')}
            </Text>
          </View>
        ) : dismissedWarning !== videoId && allowance.data && allowance.data.remaining <= 1 ? (
          /* Dismissal belongs to the viewing session, across ticket rotations. */
          <View className="absolute inset-x-0 flex-row items-center bg-warning px-2" style={{ top: immersive ? insets.top : 0, left: immersive ? insets.left : 0, right: immersive ? insets.right : 0 }}>
            <Text variant="caption" className="flex-1 text-black">
              {allowance.data.remaining <= 0
                ? t('player.playsExhausted')
                : t('player.lastPlayWarning')}
            </Text>
            <IconButton icon="close" accessibilityLabel={t('common.close')} color="#000000" onPress={() => setDismissedWarning(videoId)} />
          </View>
        ) : null}
      </View>
    </SecureContentView>
  );

  const settingsSheet = settingsPanel !== null && (
    <PlayerSettingsSheet
      visible
      initialPanel={settingsPanel}
      onClose={closeSettings}
      availableQualities={availableQualities}
      captions={ticket.captions}
      activeCaption={activeCaption}
      onSelectCaption={setActiveCaption}
      autoQualityLabel={activeQualityLabel}
    />
  );

  // One shell for both layouts, so switching between them keeps the same
  // native VideoView (see PlayerFrame).
  return (
    <PlayerFrame
      immersive={immersive}
      header={
        <PlayerHeader title={title} subtitle={subtitle} onClose={closePlayer} topInset={insets.top} />
      }
      dock={
        <PlayerDock
          playing={playing}
          buffering={buffering || phase === 'refreshing'}
          position={position}
          duration={duration || ticket.resumePositionSeconds}
          muted={muted}
          hasCaptions={ticket.captions.length > 0}
          captionsOn={activeCaption !== null}
          onPlayPause={onPlayPause}
          onSeek={onSeek}
          onSeekBy={onSeekBy}
          onToggleMute={onToggleMute}
          onOpenSettings={(panel) => setSettingsPanel(panel)}
          onToggleFullscreen={() => void toggleFullscreen()}
          bottomInset={insets.bottom}
        />
      }
      overlay={settingsSheet}
    >
      {surface}
    </PlayerFrame>
  );
}

function Blocked({
  title,
  body,
  actionLabel,
  onAction,
  onClose,
}: {
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
    <View className="flex-1 items-center justify-center bg-black px-8">
      <View className="mb-4 h-16 w-16 items-center justify-center rounded-full bg-white/10">
        <Icon name="shieldAlert" size={30} color="#FFFFFF" />
      </View>

      <Text variant="h3" className="text-center text-white">
        {title}
      </Text>
      <Text
        variant="caption"
        className="mt-2 max-w-[320px] text-center text-white/70"
      >
        {body}
      </Text>

      <View className="mt-6 flex-row gap-3">
        {actionLabel && onAction ? (
          <Button label={actionLabel} onPress={onAction} />
        ) : null}
        <Button label={t('common.close')} variant="secondary" onPress={onClose} />
      </View>
    </View>
  );
}
