// Vendored from mbaliga/Shared-Libraries-asoc, rhythm-feed 0.1.0 (rhythm-feed/src/main/java/com/asystemofcells/rhythmfeed/RhythmFeedProvider.java).
// Do not edit here: change it upstream and copy it back unchanged, so every producer serves the same rhythm-feed/1.
// scripts/apply-android-rhythm-feed.mjs copies it into the generated Android project (test/rhythm-feed-android-patch.test.mjs checks the copy).
package com.asystemofcells.rhythmfeed;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.UriMatcher;
import android.database.Cursor;
import android.net.Uri;

/**
 * The read-only provider of rhythm-feed/1. Declare it in the app's manifest with the app's own
 * authority and read permission (docs/RHYTHM_FEED.md has the snippet). It writes nothing, accepts no
 * writes, and answers only callers that hold the permission the person granted.
 */
public class RhythmFeedProvider extends ContentProvider {
    private static final int OBSERVATIONS = 1;
    private static final int SIGNALS = 2;
    private UriMatcher matcher;

    @Override
    public boolean onCreate() {
        String authority = RhythmFeedContract.authority(getContext().getPackageName());
        matcher = new UriMatcher(UriMatcher.NO_MATCH);
        matcher.addURI(authority, RhythmFeedContract.PATH_OBSERVATIONS, OBSERVATIONS);
        matcher.addURI(authority, RhythmFeedContract.PATH_SIGNALS, SIGNALS);
        return true;
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        RhythmFeedStore store = RhythmFeedStore.get(getContext());
        switch (matcher.match(uri)) {
            case OBSERVATIONS:
                long since = parseLong(uri.getQueryParameter(RhythmFeedContract.PARAM_SINCE), 0L);
                int limit = (int) Math.min(parseLong(uri.getQueryParameter(RhythmFeedContract.PARAM_LIMIT),
                    RhythmFeedContract.DEFAULT_LIMIT), RhythmFeedContract.DEFAULT_LIMIT);
                return store.observations(since, System.currentTimeMillis(), limit);
            case SIGNALS:
                return store.signals();
            default:
                return null;
        }
    }

    @Override
    public String getType(Uri uri) {
        return "vnd.android.cursor.dir/vnd.asystemofcells.rhythmfeed";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("rhythm-feed is read-only");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("rhythm-feed is read-only");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("rhythm-feed is read-only");
    }

    private static long parseLong(String s, long fallback) {
        if (s == null) return fallback;
        try {
            return Long.parseLong(s);
        } catch (NumberFormatException e) {
            return fallback;
        }
    }
}
