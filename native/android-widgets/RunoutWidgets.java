package com.runout.app;

import android.content.Context;

import com.asystemofcells.widgetkit.Face;
import com.asystemofcells.widgetkit.KitWidget;
import com.asystemofcells.widgetkit.Snapshot;
import com.asystemofcells.widgetkit.WidgetKit;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Runout's home screen widgets (docs/WIDGETS.md). The page publishes a short summary (src/widgets.js) whenever what plays, the queue, the
 * tapes or the saved stations change, and each widget below draws from it. No timer, no network, no new permission.
 *
 * Whether music is really playing comes from {@link MediaPlaybackService}, never from the summary: a summary can outlive the app.
 */
public final class RunoutWidgets {
    static final String FILE = "runout";

    private RunoutWidgets() { }

    @SuppressWarnings("unchecked")
    static final Class<? extends KitWidget>[] ALL = new Class[] {Mixtape.class, NowPlaying.class, UpNext.class, Tapes.class, Stations.class, QuickStart.class};
    @SuppressWarnings("unchecked")
    static final Class<? extends KitWidget>[] PLAYING = new Class[] {Mixtape.class, NowPlaying.class, UpNext.class};

    static void changed(Context c) { WidgetKit.refresh(c, ALL); }
    static void playingChanged(Context c) { WidgetKit.refresh(c, PLAYING); }

    // ── reading the summary ──

    private static JSONObject read(Context c) { JSONObject o = Snapshot.read(c, FILE); return o == null ? new JSONObject() : o; }
    private static JSONObject obj(JSONObject o, String k) { JSONObject x = o.optJSONObject(k); return x == null ? new JSONObject() : x; }
    private static JSONArray list(JSONObject o, String k) { JSONArray x = o.optJSONArray(k); return x == null ? new JSONArray() : x; }

    private static Face first(Context c, int label, int title, int body, int glyph, String open) {
        return new Face().label(c.getString(label)).title(c.getString(title)).body(c.getString(body)).glyph(glyph).tap(open(c, open));
    }
    private static android.app.PendingIntent open(Context c, String what) { return WidgetKit.open(c, MainActivity.class, what); }

    /** The three keys. While the player is alive they act at once; otherwise Play opens Runout, which picks up where it left off. */
    private static void keys(Context c, Face f, boolean playing, boolean radio, boolean nextFirst) {
        boolean live = MediaPlaybackService.live();
        Face.Pad play = new Face.Pad(playing ? R.drawable.rw_pause : R.drawable.rw_play, c.getString(playing ? R.string.rw_pause : R.string.rw_play), true,
            live ? RunoutWidgetControl.press(c, playing ? "pause" : "play") : open(c, "resume"));
        if (radio) { f.pad(play); return; }
        Face.Pad prev = new Face.Pad(R.drawable.rw_prev, c.getString(R.string.rw_prev), live ? RunoutWidgetControl.press(c, "previous") : open(c, "player"));
        Face.Pad next = new Face.Pad(R.drawable.rw_next, c.getString(R.string.rw_next), live ? RunoutWidgetControl.press(c, "next") : open(c, "player"));
        f.pad(nextFirst ? next : prev).pad(play).pad(nextFirst ? prev : next);
    }

    abstract static class Base extends KitWidget {
        @Override protected Face trouble(Context c) {
            return new Face().label(c.getString(R.string.rw_app)).title(c.getString(R.string.rw_trouble)).glyph(R.drawable.rw_tape).tap(open(c, "player"));
        }
    }

    // ── the widgets ──

    /** The owner's cassette: the tape in the deck, or the last one played. */
    public static final class Mixtape extends Base {
        @Override protected Face face(Context c, int id) {
            JSONObject all = read(c), tape = obj(all, "tape");
            String name = tape.optString("name");
            if (name.isEmpty()) {
                Face f = first(c, R.string.rw_mixtape, R.string.rw_no_tape, R.string.rw_no_tape_body, R.drawable.rw_tape, "newtape");
                return f.fill(new CassetteArt(c.getString(R.string.rw_blank_tape), 0f, 0)).says(c.getString(R.string.rw_no_tape));
            }
            boolean mine = "mixtape".equals(obj(all, "now").optString("source"));
            return tape(c, name, tape.optInt("song"), tape.optInt("songs"), (float) tape.optDouble("wound", 0), tape.optInt("ink"), mine && MediaPlaybackService.sounding(), tape.optString("id"));
        }
        @Override protected Face sample(Context c) { return tape(c, c.getString(R.string.rw_sample_tape), 3, 12, .32f, 0, false, ""); }

        private Face tape(Context c, String name, int song, int songs, float wound, int ink, boolean playing, String id) {
            String where = song > 0 && songs > 0 ? c.getString(R.string.rw_song_of, song, songs) : "";
            Face f = new Face().label(c.getString(R.string.rw_mixtape)).title(name).body(where).glyph(R.drawable.rw_tape)
                .fill(new CassetteArt(name, wound, ink)).tap(open(c, id.isEmpty() ? "tapes" : "tape:" + id))
                .says(c.getString(playing ? R.string.rw_says_playing : R.string.rw_says_tape, name) + (where.isEmpty() ? "" : ". " + where));
            if (MediaPlaybackService.live() && playing) keys(c, f, true, false, true);
            else {
                // A tape that isn't in the deck: Play puts it there.
                f.pad(new Face.Pad(R.drawable.rw_play, c.getString(R.string.rw_play), true, open(c, id.isEmpty() ? "tapes" : "tape:" + id)));
            }
            return f;
        }
    }

    /** Whatever is on: a record, a tape or a station. */
    public static final class NowPlaying extends Base {
        @Override protected Face face(Context c, int id) {
            JSONObject now = obj(read(c), "now");
            String title = now.optString("title");
            if (title.isEmpty()) return first(c, R.string.rw_now, R.string.rw_nothing, R.string.rw_nothing_body, R.drawable.rw_disc, "player").art(new RecordArt(null, 0f));
            return now(c, title, now.optString("by"), now.optString("album"), "radio".equals(now.optString("source")), MediaPlaybackService.sounding(),
                new RecordArt(MediaPlaybackService.cover(), (float) now.optDouble("at", 0)));
        }
        @Override protected Face sample(Context c) { return now(c, c.getString(R.string.rw_sample_song), c.getString(R.string.rw_sample_artist), "", false, true, new RecordArt(null, .4f)); }

        private Face now(Context c, String title, String by, String album, boolean radio, boolean playing, RecordArt art) {
            Face f = new Face().label(c.getString(radio ? R.string.rw_radio : R.string.rw_now)).title(title)
                .body(by.isEmpty() ? album : album.isEmpty() || album.equals(by) ? by : by + "\n" + album).glyph(playing ? R.drawable.rw_play : R.drawable.rw_pause)
                .asOf(c.getString(playing ? R.string.rw_is_playing : R.string.rw_is_paused)).art(art).tap(open(c, "player"));
            keys(c, f, playing, radio, false);
            return f;
        }
    }

    /** The queue. */
    public static final class UpNext extends Base {
        @Override protected Face face(Context c, int id) {
            JSONObject all = read(c);
            JSONArray next = list(all, "next");
            if (next.length() == 0) return first(c, R.string.rw_next_up, R.string.rw_queue_empty, R.string.rw_queue_empty_body, R.drawable.rw_list, "songs");
            Face f = new Face().label(c.getString(R.string.rw_next_up)).glyph(R.drawable.rw_list).tap(open(c, "queue"));
            for (int i = 0; i < next.length(); i++) {
                JSONObject t = next.optJSONObject(i);
                if (t != null) f.row(new Face.Row(t.optString("title"), t.optString("by"), "", 0, null));
            }
            return f.more(all.optInt("nextInAll", next.length()), c.getString(R.string.rw_more));
        }
        @Override protected Face sample(Context c) {
            String[] names = c.getResources().getStringArray(R.array.rw_sample_queue);
            Face f = new Face().label(c.getString(R.string.rw_next_up)).glyph(R.drawable.rw_list);
            for (String n : names) f.row(new Face.Row(n, c.getString(R.string.rw_sample_artist), "", 0, null));
            return f;
        }
    }

    /** The person's own tapes, last used first. A press plays one. */
    public static final class Tapes extends Base {
        @Override protected Face face(Context c, int id) {
            JSONObject all = read(c);
            JSONArray tapes = list(all, "tapes");
            if (tapes.length() == 0) return first(c, R.string.rw_tapes, R.string.rw_no_tape, R.string.rw_no_tape_body, R.drawable.rw_tape, "newtape");
            Face f = new Face().label(c.getString(R.string.rw_tapes)).glyph(R.drawable.rw_tape).tap(open(c, "tapes"));
            for (int i = 0; i < tapes.length(); i++) {
                JSONObject t = tapes.optJSONObject(i);
                if (t != null) f.row(new Face.Row(t.optString("name"), songs(c, t.optInt("songs")), t.optString("mark"), R.drawable.rw_tape, open(c, "tape:" + t.optString("id"))));
            }
            return f.more(all.optInt("tapesInAll", tapes.length()), c.getString(R.string.rw_more));
        }
        @Override protected Face sample(Context c) {
            Face f = new Face().label(c.getString(R.string.rw_tapes)).glyph(R.drawable.rw_tape);
            int n = 9;
            for (String s : c.getResources().getStringArray(R.array.rw_sample_tapes)) f.row(new Face.Row(s, songs(c, n += 3), "C60", R.drawable.rw_tape, open(c, "tapes")));
            return f;
        }
        private static String songs(Context c, int n) { return c.getResources().getQuantityString(R.plurals.rw_songs, n, n); }
    }

    /** Favourite stations, then recent ones. A press tunes in. */
    public static final class Stations extends Base {
        @Override protected Face face(Context c, int id) {
            JSONObject all = read(c);
            JSONArray st = list(all, "stations");
            if (st.length() == 0) return first(c, R.string.rw_stations, R.string.rw_no_station, R.string.rw_no_station_body, R.drawable.rw_radio, "radio");
            Face f = new Face().label(c.getString(R.string.rw_stations)).glyph(R.drawable.rw_radio).tap(open(c, "radio"));
            for (int i = 0; i < st.length(); i++) {
                JSONObject s = st.optJSONObject(i);
                if (s != null) f.row(new Face.Row(s.optString("name"), s.optString("about"), "", s.optBoolean("fav") ? R.drawable.rw_star : R.drawable.rw_radio, open(c, "station:" + s.optString("key"))));
            }
            return f.more(all.optInt("stationsInAll", st.length()), c.getString(R.string.rw_more));
        }
        @Override protected Face sample(Context c) {
            Face f = new Face().label(c.getString(R.string.rw_stations)).glyph(R.drawable.rw_radio);
            for (String s : c.getResources().getStringArray(R.array.rw_sample_stations)) f.row(new Face.Row(s, "", "", R.drawable.rw_star, open(c, "radio")));
            return f;
        }
    }

    /** Four ways in. */
    public static final class QuickStart extends Base {
        @Override protected Face face(Context c, int id) {
            return new Face().label(c.getString(R.string.rw_app)).glyph(R.drawable.rw_disc).tap(open(c, "player"))
                .pad(new Face.Pad(R.drawable.rw_spark, c.getString(R.string.rw_right_now), true, open(c, "rightnow")))
                .pad(new Face.Pad(R.drawable.rw_search, c.getString(R.string.rw_search), open(c, "search")))
                .pad(new Face.Pad(R.drawable.rw_tape, c.getString(R.string.rw_tapes), open(c, "tapes")))
                .pad(new Face.Pad(R.drawable.rw_radio, c.getString(R.string.rw_radio), open(c, "radio")));
        }
        @Override protected Face sample(Context c) { return face(c, 0); }
    }
}
