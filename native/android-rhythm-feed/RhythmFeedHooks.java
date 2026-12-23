package com.runout.app;

import android.content.Context;

import com.asystemofcells.rhythmfeed.RhythmFeedContract;
import com.asystemofcells.rhythmfeed.RhythmFeedStore;

import java.util.TimeZone;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

/**
 * Runout's side of rhythm-feed/1 (README, "Sharing with Ebbflow"): how much the person listened and when, as totals only.
 *
 *   runout.listening.minutes   minutes of actual playback, split into the clock hours they fell in
 *   runout.sessions            listening sessions started (a resume within 10 minutes of a pause is the same session)
 *
 * Nothing about what was played is ever written: no title, artist, album, file or station. The rows stay in the app's own storage and are
 * served only by the permission-guarded RhythmFeedProvider, to an app the person allowed (e.g. Ebbflow). No network.
 *
 * MediaPlaybackService calls {@link #playing} wherever the play state changes; transitions are worked out here, so repeated calls are harmless.
 * All state and every database write live on one background thread, and any failure is swallowed: this must never touch playback.
 * Lives in native/android-rhythm-feed/ and is copied next to MediaPlaybackService by scripts/apply-android-rhythm-feed.mjs.
 */
final class RhythmFeedHooks {
    private RhythmFeedHooks() {}

    static final String MINUTES = "runout.listening.minutes";
    static final String SESSIONS = "runout.sessions";
    static final long SAME_SESSION_GAP_MS = 10L * 60L * 1000L;
    /** A stretch longer than this between two writes is a wall-clock jump, not listening (the hourly checkpoint keeps real ones under ~1 h). */
    static final long MAX_STRETCH_MS = 2L * 60L * 60L * 1000L;
    private static final long HOUR_MS = 3_600_000L;

    private static final ScheduledExecutorService io = Executors.newSingleThreadScheduledExecutor(new ThreadFactory() {
        @Override public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "runout-rhythm-feed");
            t.setDaemon(true);
            return t;
        }
    });
    private static volatile Context app;

    // ── touched only on the io thread ──
    private static boolean playing = false;
    private static long since = 0;               // start of the stretch not yet written
    private static long lastEnd = Long.MIN_VALUE; // when the last stretch ended (same-session test)
    private static ScheduledFuture<?> checkpoint;

    /** Remembers the application context and describes both signals once. Any thread. */
    static void init(Context ctx) {
        if (ctx == null || app != null) return;
        synchronized (RhythmFeedHooks.class) {
            if (app != null) return;
            app = ctx.getApplicationContext();
        }
        run(new Runnable() { @Override public void run() {
            RhythmFeedStore s = RhythmFeedStore.get(app);
            s.defineSignal(MINUTES, "Listening", "min", "context", RhythmFeedContract.ROLLUP_SUM);
            s.defineSignal(SESSIONS, "Listening sessions", "count", "context", RhythmFeedContract.ROLLUP_SUM);
        } });
    }

    /** The play state as the playback layer now knows it. ctx may be null when the caller has none. Any thread. */
    static void playing(Context ctx, final boolean p) {
        if (ctx != null) init(ctx);
        if (app == null) return;                 // not set up yet: the service start that follows reports the same state with a context
        final long now = System.currentTimeMillis();
        run(new Runnable() { @Override public void run() { onPlaying(p, now); } });
    }

    private static void onPlaying(boolean p, long now) {
        if (p == playing) return;
        RhythmFeedStore s = RhythmFeedStore.get(app);
        if (p) {
            playing = true;
            since = now;
            if (lastEnd == Long.MIN_VALUE || now - lastEnd >= SAME_SESSION_GAP_MS || now < lastEnd) s.addToHour(SESSIONS, now, 1.0, "count");
            scheduleCheckpoint(now);
        } else {
            playing = false;
            if (checkpoint != null) { checkpoint.cancel(false); checkpoint = null; }
            flush(s, now);
            lastEnd = now;
        }
    }

    /** Writes the minutes since the last write, up to end, into the hours they fell in. */
    private static void flush(RhythmFeedStore s, long end) {
        if (end > since && end - since <= MAX_STRETCH_MS) s.addMinutesAcrossHours(MINUTES, since, end);
        since = Math.max(since, end);
    }

    /**
     * While playing, the hour that just ended is written at its boundary, so an hour's row is complete soon after it ends (a reader is served
     * a row only once its hour is over, and it should not change after that). The wake lock the service holds while playing keeps this ticking.
     */
    private static void scheduleCheckpoint(long now) {
        final long boundary = RhythmFeedContract.hourStart(now, TimeZone.getDefault()) + HOUR_MS;
        try {
            checkpoint = io.schedule(new Runnable() { @Override public void run() {
                try {
                    if (!playing) return;
                    long t = Math.min(System.currentTimeMillis(), boundary);
                    flush(RhythmFeedStore.get(app), t);
                    scheduleCheckpoint(System.currentTimeMillis());   // the next boundary (or this one again if the clock ran early)
                } catch (Throwable ignored) { }
            } }, Math.max(0L, boundary - now), TimeUnit.MILLISECONDS);
        } catch (Throwable ignored) { checkpoint = null; }
    }

    private static void run(final Runnable r) {
        try {
            io.execute(new Runnable() { @Override public void run() { try { r.run(); } catch (Throwable ignored) { } } });
        } catch (Throwable ignored) { }
    }
}
